# M009 Slice 2 officer property access

## Set up and verify

1. As an administrator, open **Officer property access**. Create a named location such as Eldama Ravine.
2. Find a property by reference or name. Set its location explicitly. Existing city, county, ownership and operational assignments are independent of this tag.
3. Find an active Operations Officer. Grant the named location with a reason. You may set an expiry in Nairobi time. Multiple separate location grants are supported.
4. Choose **Temporary property exception** to grant a single property outside the location scope. A reason and a future expiry are required.
5. Review the selected officer's grant history and revoke access with a reason when it is no longer needed. A property covered by another active grant remains visible.

An Operations Officer starts with an empty **Assigned properties** view. Each list, search, paginated request and direct lookup checks current grants on the server. Untagged properties require a property exception. A location change updates membership on the next read. Names represent explicit locations and carry no geographic inheritance.

The officer API returns only basic property summaries. Tenant and landlord identities, notes, documents, photos, payments, exports, workflows and mutations remain outside this slice. Admin property and separately governed staff and resident access continue through their existing routes. Role assignments are unchanged. No hosted schema migration or scope grant is authorised by this PR.

The additive database migration creates the location and grant tables with no initial grants and leaves existing properties untagged. Scope grants, revocation and property tagging are audited.
