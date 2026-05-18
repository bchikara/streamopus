// Backgrounds are fully handled by REST: GET/POST/DELETE /api/backgrounds
export const backgroundResolvers = {
  Query: {},
  Mutation: {},
  Background: {
    id: (parent: any) => String(parent._id || parent.id),
  },
};
