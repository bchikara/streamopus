/** A SCIM refusal: HTTP status, detail and the RFC 7644 scimType (services/scim/, answered as a SCIM Error). */
export class ScimFault extends Error {
  constructor(readonly status: number, message: string, readonly scimType?: string) { super(message); }
}
