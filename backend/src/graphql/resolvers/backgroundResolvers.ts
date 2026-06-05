// Backgrounds are fully handled by REST: GET/POST/DELETE /api/backgrounds
interface BackgroundRoot {
  _id?: unknown;
  id?: unknown;
}

export const backgroundResolvers = {
  Query: {},
  Mutation: {},
  Background: {
    id: (parent: BackgroundRoot) => String(parent._id || parent.id),
  },
};
