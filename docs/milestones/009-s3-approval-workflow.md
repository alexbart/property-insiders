# M009 Slice 3 approval workflow

Operations Officers open **Approval requests**, search for a property in their active scope, and create a draft. Administrators can make requests from **Review inbox > My requests**. A draft can carry up to four PDF, JPG or PNG files of up to 2 MB each. Files appear under the revision to which they were attached.

Submit the draft to place that revision in the administrator inbox. The submitted fields and documents stay available in history. A different administrator must record a decision and comment. A returned request begins a new draft revision. Its earlier evidence remains available, and documents for the revised submission must be attached again.

Requests and files are access-controlled. An officer loses access to requests and files when the property leaves their scope. Administrators can read request history. Attachments are stored in PostgreSQL and served only as authenticated downloads. File type signatures and size are checked. Files are not scanned for malware in this slice.

Approval records a decision only. It does not create tenant, landlord or vendor records, execute a requisition, post to a ledger, or change M006. The database migration creates empty approval tables and adds no role assignments. Use disposable PostgreSQL for local testing and apply the migration to hosted UAT only after separate approval.
