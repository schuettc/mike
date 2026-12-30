import {
    BedrockClient,
    ListFoundationModelsCommand,
    ListInferenceProfilesCommand,
} from "@aws-sdk/client-bedrock";
import type { Db } from "../../lib/supabase";
import {
    bedrockCredentials,
    bedrockIamCredentials,
    bedrockServiceUrl,
    envBedrockCredentials,
} from "../../lib/llm/cloudProviders";
import { getEffectiveApiKeys } from "../../lib/providerCredentials/index";
import { catalogFailureReason } from "./models.compatible";
import type { CatalogModel, CatalogResult } from "./models.types";

function modelId(value: unknown): value is string {
    return typeof value === "string" && value.length > 0 && value.length <= 200 && !/\s/.test(value);
}

/** Regional foundation models and account-visible inference profiles. No keys leave the backend. */
export async function listBedrockModels(
    db: Db,
    userId: string,
    orgId?: string | null,
): Promise<CatalogResult> {
    // Reading the user's keys is Mike's own work: a failure there is an
    // internal error to log, not a provider outage.
    let credentials: ReturnType<typeof bedrockCredentials>;
    try {
        credentials = bedrockCredentials(
            await getEffectiveApiKeys(userId, orgId, db),
        );
    } catch (error) {
        return { ok: false, kind: "error", error };
    }
    if (!credentials) return {
        ok: false, kind: "missing_api_key", code: "missing_api_key",
        detail: "An Amazon Bedrock API key and AWS region are required to list models.",
    };
    const { apiKey, region } = credentials;
    try {
        // Operator application profiles contain private account identifiers.
        const env = envBedrockCredentials();
        const operatorAccount = !!env && env.apiKey === apiKey;
        const base = bedrockServiceUrl("bedrock", region);
        const signal = AbortSignal.timeout(15_000);
        const read = async (path: string): Promise<Record<string, unknown>> => {
            const response = await fetch(`${base}${path}`, {
                headers: { Authorization: `Bearer ${apiKey}` },
                redirect: "error", signal,
            });
            // Do not retain provider response bodies: they may contain account or credential details.
            if (!response.ok) throw new Error(`Bedrock model catalog request failed (${response.status})`);
            const payload: unknown = await response.json();
            if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid Bedrock catalog response");
            return payload as Record<string, unknown>;
        };
        const models = new Map<string, CatalogModel>();
        const foundation = await read("/foundation-models?byOutputModality=TEXT");
        if (!Array.isArray(foundation.modelSummaries)) throw new Error("Invalid Bedrock foundation model list");
        const textArns = new Set<string>();
        for (const model of foundation.modelSummaries) {
            if (!model || !modelId(model.modelId) || !model.outputModalities?.includes("TEXT") || model.modelLifecycle?.status === "LEGACY") continue;
            if (typeof model.modelArn === "string") textArns.add(model.modelArn);
            if (!model.inferenceTypesSupported?.includes("ON_DEMAND")) continue;
            models.set(model.modelId, { id: model.modelId, label: typeof model.modelName === "string" ? model.modelName : model.modelId });
        }
        // Foundation ARNs in cross-region profiles differ only in their
        // region, so profiles are matched on the part after
        // ":foundation-model/" — computed once here, not once per foundation
        // model for every model of every profile.
        const foundationSuffix = (arn: string) => arn.split(":foundation-model/")[1];
        const textModelSuffixes = new Set([...textArns].map(foundationSuffix));
        let token: string | undefined;
        const seen = new Set<string>();
        do {
            const profiles = await read(`/inference-profiles?maxResults=1000${token ? `&nextToken=${encodeURIComponent(token)}` : ""}`);
            if (!Array.isArray(profiles.inferenceProfileSummaries)) throw new Error("Invalid Bedrock inference profile list");
            for (const profile of profiles.inferenceProfileSummaries) {
                if (!profile || !modelId(profile.inferenceProfileId) || profile.status !== "ACTIVE") continue;
                if (operatorAccount && (profile.type !== "SYSTEM_DEFINED" || profile.inferenceProfileId.startsWith("arn:"))) continue;
                const isText = Array.isArray(profile.models) && profile.models.some((entry: { modelArn?: unknown }) =>
                    typeof entry?.modelArn === "string" && textModelSuffixes.has(foundationSuffix(entry.modelArn)));
                if (!isText) continue;
                models.set(profile.inferenceProfileId, { id: profile.inferenceProfileId, label: typeof profile.inferenceProfileName === "string" ? profile.inferenceProfileName : profile.inferenceProfileId });
            }
            token = typeof profiles.nextToken === "string" && profiles.nextToken ? profiles.nextToken : undefined;
            if (token && (seen.has(token) || seen.size >= 100)) throw new Error("Invalid Bedrock catalog pagination");
            if (token) seen.add(token);
        } while (token);
        return { ok: true, models: [...models.values()].sort((a, b) => a.label.localeCompare(b.label)) };
    } catch (error) {
        return { ok: false, kind: "upstream", error: new Error(`Amazon Bedrock model catalog could not be loaded: ${catalogFailureReason(error)}`) };
    }
}

/**
 * The Amazon Bedrock (IAM) catalog client. Explicit endpoint, as for API
 * keys: never AWS_ENDPOINT_URL* from the environment. SigV4 only: the SDK
 * otherwise switches to bearer auth whenever AWS_BEARER_TOKEN_BEDROCK is set.
 */
export function bedrockCatalogClient(region: string, endpoint: string): BedrockClient {
    return new BedrockClient({ region, endpoint, authSchemePreference: ["sigv4"] });
}

/**
 * Amazon Bedrock (IAM): the same catalog as listBedrockModels, listed with the
 * deployment's AWS role. It never reads a user's or organization's key, so
 * the user and organization do not change what it lists.
 */
export async function listBedrockIamModels(): Promise<CatalogResult> {
    const credentials = bedrockIamCredentials();
    if (!credentials) return {
        ok: false, kind: "missing_api_key", code: "missing_api_key",
        detail: "Amazon Bedrock (IAM) is not configured on this server.",
    };
    const { region } = credentials;
    try {
        const client = bedrockCatalogClient(region, bedrockServiceUrl("bedrock", region));
        const abortSignal = AbortSignal.timeout(15_000);
        const models = new Map<string, CatalogModel>();
        // Foundation ARNs in cross-region profiles differ only in their region.
        const foundationSuffix = (arn = "") => arn.split(":foundation-model/")[1];
        const textModels = new Set<string>();
        const foundation = await client.send(new ListFoundationModelsCommand({ byOutputModality: "TEXT" }), { abortSignal });
        for (const model of foundation.modelSummaries ?? []) {
            if (!modelId(model.modelId) || model.modelLifecycle?.status === "LEGACY") continue;
            textModels.add(foundationSuffix(model.modelArn));
            if (!model.inferenceTypesSupported?.includes("ON_DEMAND")) continue;
            models.set(model.modelId, { id: model.modelId, label: model.modelName ?? model.modelId });
        }
        let nextToken: string | undefined;
        do {
            // The role is the operator's account: its application profiles carry private identifiers.
            const profiles = await client.send(new ListInferenceProfilesCommand({ maxResults: 1000, typeEquals: "SYSTEM_DEFINED", nextToken }), { abortSignal });
            for (const { inferenceProfileId: id, inferenceProfileName, type, status, models: routed } of profiles.inferenceProfileSummaries ?? []) {
                if (!modelId(id) || type !== "SYSTEM_DEFINED" || status !== "ACTIVE") continue;
                if (!routed?.some((entry) => textModels.has(foundationSuffix(entry.modelArn)))) continue;
                models.set(id, { id, label: inferenceProfileName ?? id });
            }
            nextToken = profiles.nextToken;
        } while (nextToken);
        return { ok: true, models: [...models.values()].sort((a, b) => a.label.localeCompare(b.label)) };
    } catch (error) {
        return { ok: false, kind: "upstream", error: new Error(`Amazon Bedrock (IAM) model catalog could not be loaded: ${catalogFailureReason(error)}`) };
    }
}
