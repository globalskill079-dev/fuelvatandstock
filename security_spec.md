# Firestore Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants
1. **Strict Owner Isolation & Verified Auth**: All application data resides under `/users/{userId}/...`. Only an authenticated Google user with `request.auth.token.email_verified == true` and `request.auth.uid == userId` may read or write their own documents.
2. **No Blanket Reads / No User Directory Enumeration**: Listing `/users` or `/users/{userId}/workspace` is denied (`allow list: if false`). PII (`email`) inside `/users/{userId}` is readable only by the owner (`get`).
3. **Master Gate & Relational Integrity**:
   - Subcollections (`stations`, `workspace`, `registerChunks`) require the parent `/users/{userId}` profile document to exist before any single-document read or write.
   - Every `RegisterChunk` requires its referenced `stationId` document to exist in `/users/{userId}/stations/{stationId}` (`exists(...)`).
   - `allow list` queries on `stations` and `registerChunks` never invoke `get()`/`exists()` and strictly enforce `resource.data.ownerId == request.auth.uid`.
4. **Path & ID Poisoning Guards**: All path IDs (`userId`, `stationId`, `docId`, `chunkId`) and entity ID fields (`ownerId`, `stationId`, `id`) must match `^[a-zA-Z0-9_-]+$` and be `<= 128` characters.
5. **Quota & Array Bounds (Denial-of-Wallet Protection)**:
   - Every string field enforces strict `.size()` upper bounds matching `firebase-blueprint.json`.
   - `RegisterChunk.records` is bounded to `<= 200` items (and type-checked `records.size() == 0 || records[0] is map`).
   - `WorkspaceManifest.chunkIds` is bounded to `<= 500` items (`chunkIds.size() == 0 || chunkIds[0] is string`).
6. **Immutability & Temporal Integrity**:
   - `ownerId`, `stationId`, `id`, and `createdAt` cannot be modified after creation.
   - `createdAt` and `updatedAt` must strictly equal server `request.time`.
   - Updates must pass full `isValid[Entity](incoming())` schema checks AND whitelist exact mutable keys via `affectedKeys().hasOnly([...])`.

## 2. The "Dirty Dozen" Attack Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Write**: Anonymous request tries to create `/users/u1`.
2. **Unverified Email Bypass**: Authenticated user with `email_verified: false` attempts to create `/users/u1/stations/co-1`.
3. **Cross-Tenant Read (PII Leak)**: Verified user `u2` calls `get` on `/users/u1` (containing `u1`'s email).
4. **Cross-Tenant List Query**: Verified user `u2` attempts `list` on `/users/u1/registerChunks`.
5. **Identity Spoofing on Create**: Verified user `u1` tries to create `/users/u1/stations/co-1` with `ownerId: "u2"`.
6. **Shadow Field Injection**: Verified user `u1` creates `/users/u1` with an extra ghost field `{ isAdmin: true }`.
7. **Orphaned Chunk Create**: Verified user `u1` creates `/users/u1/registerChunks/chunk1` referencing nonexistent `stationId: "missing-station"`.
8. **ID Poisoning Attack**: Verified user `u1` attempts write to `/users/u1/stations/bad$id..with..slash` or a >128 char ID.
9. **Immortal Field Tampering**: Verified user `u1` updates `/users/u1/stations/co-1` attempting to mutate `createdAt` or `ownerId` or `id`.
10. **Client Timestamp Forgery**: Verified user `u1` creates `/users/u1/workspace/manifest` with a backdated `createdAt` instead of `serverTimestamp()`.
11. **Array Overflow / Denial-of-Wallet**: Verified user `u1` creates a `RegisterChunk` with `records.size() > 200` (e.g., 201 items) or oversized `records[0]` non-map element.
12. **Value Poisoning on Update**: Verified user `u1` updates `RegisterChunk.kind` to `"admin_dump"` (violating `kind in ['sales', 'purchases']`) or sets `updatedAt` to a string.
