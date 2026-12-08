# M009 Slice 1 role migration review

Operations Officer receives sign-in, sign-out and own-session access. Assign it independently. A conflicting assignment resolves to Operations Officer access until corrected. Legacy assignments remain unchanged.

Use a dedicated local UAT database and development settings. The report contains user IDs, status, current assignments and effective permissions, eligibility and proposed permissions. Keep it in restricted storage.

Run `pnpm --filter backend roles:migrate:operations-officers` to inventory legacy assignments. Pass a reviewed JSON mapping to obtain a dry-run hash. Each mapping entry contains `userId`, the exact name list in `from` (AGENT, FINANCE_OFFICER, or both), and `to` set to OPERATIONS_OFFICER. Users with additional roles require separate review. Run the same command with that file and `--apply=<hash>` only after explicit approval of the mapping. The command refuses hosted targets and checks the database identity before writing.

The audit event records the removed assignment IDs, role IDs, assignment dates and assigning actor, as well as the replacement assignment ID and preview hash. To review a rollback, retrieve the batch by request ID, compare each current assignment with the recorded replacement, and use the audited originals to prepare the restore. Stop for independent review if an assignment changed, if a role is unavailable, or if the effective permissions differ from the approved rollback. Do not delete migration audit events.

This slice excludes production migration execution, property scoping, onboarding approvals, financial posting and changes to M006.
