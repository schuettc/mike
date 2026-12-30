// Secrets that only one deployment's own code reads, and the roles that read
// them, in the same form as SECRET_GRANTS in roleSecrets.ts.
//
// The open-source tree has none. A fork or a hosted deployment that adds a
// secret lists it here rather than in roleSecrets.ts, so the shared table
// merges cleanly with upstream. The same contract test covers both.
//
// Keep this file free of imports, like the table it extends.

export const DEPLOYMENT_SECRET_GRANTS = {
  // How ECS hands a task its IAM role; the AWS SDK's credential chain reads it
  // when S3 has no stored keys (lib/storage/s3.ts). The skill sync uploads
  // skill assets to S3, and would lose it as an unlisted, secret-looking name.
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: ["api", "worker", "skill-sync"],
} as const;
