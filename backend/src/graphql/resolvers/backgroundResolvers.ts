import { GraphQLError } from 'graphql';
import { createWriteStream } from 'fs';
import { mkdir } from 'fs/promises';
import path from 'path';
import mongoose from 'mongoose';
import Background from '../../models/Background';
import { GraphQLContext } from '../context';

interface UploadFile {
  filename: string;
  mimetype: string;
  encoding: string;
  createReadStream: () => NodeJS.ReadableStream;
}

export const backgroundResolvers = {
  Background: {
    id: (parent: any) => parent._id.toString(),
  },
  Query: {
    // @desc    Get user's saved backgrounds
    // @access  Private
    userBackgrounds: async (_: any, __: any, context: GraphQLContext) => {
      console.log('🔍 userBackgrounds called, context.user:', context.user ? context.user.userId : 'null');

      if (!context.user) {
        throw new GraphQLError('Not authenticated', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      try {
        const userId = new mongoose.Types.ObjectId(context.user.userId);
        console.log('🔍 Querying backgrounds for userId:', userId.toString());

        const backgrounds = await Background.find({ userId })
          .sort({ createdAt: -1 })
          .lean();

        console.log(`✅ Found ${backgrounds.length} backgrounds for user ${context.user.userId}`);
        console.log('📋 Backgrounds:', JSON.stringify(backgrounds, null, 2));
        return backgrounds;
      } catch (error: any) {
        console.error('Get backgrounds error:', error);
        throw new GraphQLError('Failed to fetch backgrounds', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },

  Mutation: {
    // @desc    Upload a background using GraphQL Upload
    // @access  Private
    uploadBackground: async (
      _: any,
      { file, name }: { file: Promise<UploadFile>; name: string },
      context: GraphQLContext
    ) => {
      console.log('🔍 uploadBackground called');
      console.log('🔍 Context user:', context.user ? context.user.userId : 'null');

      if (!context.user) {
        throw new GraphQLError('Not authenticated', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      try {
        console.log('🔍 Awaiting file...');
        const { createReadStream, filename, mimetype } = await file;
        console.log('🔍 File received:', { filename, mimetype });

        // Validate file type
        if (!mimetype.startsWith('image/')) {
          throw new GraphQLError('File must be an image', {
            extensions: { code: 'BAD_USER_INPUT' },
          });
        }

        // Create uploads directory if it doesn't exist
        const uploadsDir = path.join(process.cwd(), 'uploads', 'backgrounds');
        await mkdir(uploadsDir, { recursive: true });

        // Generate unique filename
        const timestamp = Date.now();
        const ext = path.extname(filename);
        const uniqueFilename = `${context.user.userId}-${timestamp}${ext}`;
        const filePath = path.join(uploadsDir, uniqueFilename);

        // Save file to disk
        await new Promise<void>((resolve, reject) => {
          const stream = createReadStream();
          const writeStream = createWriteStream(filePath);

          stream.pipe(writeStream);

          writeStream.on('finish', () => resolve());
          writeStream.on('error', reject);
        });

        // Generate URL
        const url = `/uploads/backgrounds/${uniqueFilename}`;

        // Save to database
        const background = await Background.create({
          userId: new mongoose.Types.ObjectId(context.user.userId),
          url,
          name: name || filename,
        });

        console.log('✅ Background uploaded via GraphQL:', background.name, 'for user:', context.user.userId);

        return background;
      } catch (error: any) {
        console.error('Upload background error:', error);
        throw new GraphQLError('Failed to upload background', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },

    // @desc    Delete a background
    // @access  Private
    deleteBackground: async (
      _: any,
      { id }: { id: string },
      context: GraphQLContext
    ) => {
      if (!context.user) {
        throw new GraphQLError('Not authenticated', {
          extensions: { code: 'UNAUTHENTICATED' },
        });
      }

      try {
        // Find background and verify ownership
        const background = await Background.findOne({
          _id: id,
          userId: new mongoose.Types.ObjectId(context.user.userId),
        });

        if (!background) {
          throw new GraphQLError('Background not found', {
            extensions: { code: 'NOT_FOUND' },
          });
        }

        // Delete from database
        await Background.findByIdAndDelete(id);

        console.log('✅ Background deleted:', background.name);

        return { success: true };
      } catch (error: any) {
        console.error('Delete background error:', error);
        throw new GraphQLError('Failed to delete background', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
    },
  },
};
