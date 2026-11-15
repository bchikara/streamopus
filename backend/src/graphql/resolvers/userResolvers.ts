import { GraphQLError } from 'graphql';
import { Request, Response } from 'express';
import User, { IUser } from '../../models/User';
interface Context {
  req: Request;
  res: Response;
  user: { userId: string } | null;
}

interface UserProfileUpdateInput {
  name?: string;
  bio?: string;
  website?: string;
  twitter?: string;
  instagram?: string;
  linkedin?: string;
  youtube?: string;
  tiktok?: string;
  facebook?: string;
}

const SOCIAL_LINK_FIELDS = ['name', 'bio', 'website', 'twitter', 'instagram', 'linkedin', 'youtube', 'tiktok', 'facebook'];

function mapUserToResponse(user: IUser) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    picture: user.picture,
    bio: user.bio,
    emailVerified: user.emailVerified,
    provider: user.provider || 'local',
    socialLinks: {
      website: user.website,
      twitter: user.twitter,
      instagram: user.instagram,
      linkedin: user.linkedin,
      youtube: user.youtube,
      tiktok: user.tiktok,
      facebook: user.facebook,
    },
    useCase: user.useCase,
    teamSize: user.teamSize,
    createdAt: user.createdAt?.toISOString(),
    updatedAt: user.updatedAt?.toISOString(),
  };
}

export const userResolvers = {
  Query: {
    me: async (_: unknown, __: unknown, context: Context) => {
      if (!context.user) {
        throw new GraphQLError('Not authenticated', { extensions: { code: 'UNAUTHENTICATED' } });
      }
      const user = await User.findById(context.user.userId);
      if (!user) {
        throw new GraphQLError('User not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return mapUserToResponse(user);
    },
  },

  Mutation: {
    updateProfile: async (_: unknown, { input }: { input: UserProfileUpdateInput }, context: Context) => {
      if (!context.user) {
        throw new GraphQLError('Not authenticated', { extensions: { code: 'UNAUTHENTICATED' } });
      }

      const updateData: Record<string, unknown> = {};
      for (const field of SOCIAL_LINK_FIELDS) {
        const value = input[field as keyof UserProfileUpdateInput];
        if (value !== undefined) updateData[field] = value;
      }

      if (typeof updateData.bio === 'string' && updateData.bio.length > 500) {
        throw new GraphQLError('Bio cannot exceed 500 characters', { extensions: { code: 'BAD_USER_INPUT' } });
      }

      const user = await User.findByIdAndUpdate(
        context.user.userId,
        { $set: updateData },
        { new: true, runValidators: true }
      ).select('-password');

      if (!user) {
        throw new GraphQLError('User not found', { extensions: { code: 'NOT_FOUND' } });
      }

      return mapUserToResponse(user);
    },
  },
};
