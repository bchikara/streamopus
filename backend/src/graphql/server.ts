import { ApolloServer } from '@apollo/server';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { makeExecutableSchema } from '@graphql-tools/schema';
import { Application } from 'express';
import bodyParser from 'body-parser';
import http from 'http';
import cors from 'cors';
import { graphqlUploadExpress } from 'graphql-upload-ts';
import { typeDefs } from './typeDefs';
import { resolvers } from './resolvers';
import { createContext, GraphQLContext } from './context';

export async function setupGraphQLServer(app: Application, httpServer: http.Server) {
  // Create executable schema
  const schema = makeExecutableSchema({
    typeDefs,
    resolvers,
  });

  // Create Apollo Server
  const server = new ApolloServer<GraphQLContext>({
    schema,
    plugins: [
      // Proper shutdown for the HTTP server
      ApolloServerPluginDrainHttpServer({ httpServer }),

      // Apollo Studio sandbox in development
      process.env.NODE_ENV === 'production'
        ? ApolloServerPluginLandingPageLocalDefault({ footer: false })
        : ApolloServerPluginLandingPageLocalDefault({
            embed: true,
            includeCookies: true,
          }),
    ],
    formatError: (formattedError, error) => {
      // Don't give the specific errors to the client in production
      if (process.env.NODE_ENV === 'production') {
        // Remove stack traces in production
        return {
          message: formattedError.message,
          locations: formattedError.locations,
          path: formattedError.path,
          extensions: {
            code: formattedError.extensions?.code,
          },
        };
      }

      // In development, return full error details
      return formattedError;
    },
    introspection: process.env.NODE_ENV !== 'production', // Enable introspection in dev
  });

  // Start Apollo Server
  await server.start();

  // CORS configuration for GraphQL endpoint
  const corsOptions = {
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      const allowedOrigins = [
        process.env.FRONTEND_URL || 'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:3002',
      ];

      // Allow localhost with any port (HTTP or HTTPS)
      const isLocalhost = origin && (origin.startsWith('http://localhost:') || origin.startsWith('https://localhost:'));

      // Allow local network IPs (192.168.x.x, 10.x.x.x, 172.16-31.x.x) - HTTP or HTTPS
      const isLocalNetwork = origin && (
        origin.match(/^https?:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/) ||
        origin.match(/^https?:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$/) ||
        origin.match(/^https?:\/\/172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}(:\d+)?$/)
      );

      if (!origin || allowedOrigins.includes(origin) || isLocalhost || isLocalNetwork) {
        callback(null, true);
      } else {
        console.warn(`⚠️ [GraphQL CORS] Blocked origin: ${origin}`);
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  };

  // Apply Apollo Server middleware to Express with file upload support
  app.post(
    '/graphql',
    cors<cors.CorsRequest>(corsOptions),
    // graphqlUploadExpress must come before bodyParser
    // It processes multipart/form-data and adds parsed operations to req.body
    graphqlUploadExpress({ maxFileSize: 500 * 1024 * 1024, maxFiles: 10 }),
    // bodyParser.json() handles application/json content-type
    // but graphqlUploadExpress already parsed multipart, so req.body is ready
    bodyParser.json({ limit: '50mb' }),
    async (req, res) => {
      try {
        console.log('📥 GraphQL request received:', {
          hasQuery: !!req.body.query,
          hasVariables: !!req.body.variables,
          operationName: req.body.operationName,
          contentType: req.headers['content-type'],
        });

        const context = await createContext({ req, res });

        // Execute the GraphQL request
        const response: any = await server.executeOperation(
          {
            query: req.body.query,
            variables: req.body.variables,
            operationName: req.body.operationName,
          },
          {
            contextValue: context,
          }
        );

        // Send response
        res.status(200).json(response.body.singleResult);
      } catch (error) {
        console.error('GraphQL execution error:', error);
        res.status(500).json({ errors: [{ message: 'Internal server error' }] });
      }
    }
  );

  console.log('');
  console.log('  🚀 GraphQL');
  console.log('  POST /graphql                       - GraphQL endpoint');
  console.log('  GET  /graphql                       - GraphQL Playground');
  console.log('');

  return server;
}
