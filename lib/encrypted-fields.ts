// Every column NUVA CLUB encrypts in the application, in one place. Key rotation
// (scripts/ops/rotate-key.ts) and the encryption of rows written before a
// column was encrypted both work from this list, so a column added here is
// covered by both.
//
// `guarded`: the table's triggers refuse updates (append-only documents, signed
// records). Rewriting their ciphertext is the one change allowed, done by the
// rotation script as the database owner with triggers suspended for that
// statement only; the plain text is never changed.
export type EncryptedField = {
  /** Postgres schema; "app" unless stated. */
  schema?: "app" | "org" | "platform";
  table: string;
  column: string;
  /** The table's key column. */
  key: string;
  kind: "text" | "bytes" | "json";
  /** Bound into every ciphertext: a value moved to another column will not decrypt. */
  context: string;
  guarded: boolean;
};

const field = (table: string, column: string, kind: EncryptedField["kind"] = "text", guarded = true): EncryptedField => ({ table, column, key: "id", kind, context: `${table}.${column}`, guarded });

export const ENCRYPTED_FIELDS: EncryptedField[] = [
  // The seed of each club's rotating check-in code.
  { ...field("clinic_settings", "checkin_secret", "text", false), key: "clinic_id" },
  // Free-text notes about members and their assessments.
  field("members", "notes", "text", false),
  field("nutrition_assessments", "observations", "text", false),
  field("nutrition_assessments", "recommendations", "text", false),
  // Two-step sign-in secrets.
  field("users", "mfa_secret", "text", false),
  field("users", "mfa_pending_secret", "text", false),
  { ...field("admins", "mfa_secret", "text", false), schema: "org" },
  { ...field("admins", "mfa_pending_secret", "text", false), schema: "org" },
  { ...field("operators", "mfa_secret", "text", false), schema: "platform" },
  { ...field("operators", "mfa_pending_secret", "text", false), schema: "platform" },
];
