import type { ProviderSettings } from "../llm";
import type { WebSearchBackend } from "../webSearch";
export type ApiKeyProvider =
    | "claude"
    | "gemini"
    | "openai"
    | "mistral"
    | "openrouter"
    | "vercel"
    | "opencode-go"
    | "bedrock"
    | "azure"
    | "azure-foundry"
    | "vertex"
    | "xai"
    | "custom"
    | "courtlistener"
    | WebSearchBackend;
export type ApiKeySource = "user" | "org" | "env" | null;
/**
 * Whose key a row is. A person's keys and an organization's keys have the
 * same shape, encryption and rules, in two tables; everything below reads
 * and writes either through this, so there is one implementation of both.
 */
export type ApiKeyOwner =
    | { kind: "user"; id: string }
    | { kind: "org"; id: string };
/** Providers whose key is only usable together with a non-secret setting. */
export type SettingsApiKeyProvider = keyof ProviderSettings;
/**
 * Amazon Bedrock (IAM) runs on the deployment's AWS role and has no key, so
 * it is reported in the status but is not an ApiKeyProvider: no key or
 * organization-key endpoint accepts it, and no row is ever saved for it.
 */
export type ApiKeyStatusProvider = ApiKeyProvider | "bedrock-iam";
export type ApiKeyStatus = Record<ApiKeyStatusProvider, boolean> & {
    sources: Record<ApiKeyStatusProvider, ApiKeySource>;
    enabled: Partial<Record<ApiKeyProvider, boolean>>;
    /**
     * The settings saved with the user's own key. Deployment (env) settings
     * are not echoed back: an operator's Azure resource is not the user's
     * business.
     */
    settings: ProviderSettings;
    /**
     * The providers this backend offers, when they differ from the web's:
     * the desktop backend sends them, a web deployment does not, and then
     * offers every one.
     */
    providers?: ApiKeyProvider[];
};
