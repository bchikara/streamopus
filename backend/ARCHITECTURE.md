# Opus Backend Architecture

## Overview
Professional MVC architecture with proper separation of concerns, comprehensive middleware, and type safety.

## Directory Structure

```
backend/src/
├── config/                 # Configuration files
│   └── database.ts        # MongoDB connection
├── controllers/            # Business logic controllers
│   ├── authController.ts  # Authentication logic
│   ├── oauthController.ts # OAuth logic
│   └── userController.ts  # User profile management
├── middleware/             # Express middleware
│   ├── authMiddleware.ts  # Authentication & authorization
│   ├── errorHandler.ts    # Global error handling
│   ├── logger.ts          # Request logging & security
│   └── validationMiddleware.ts  # Input validation
├── models/                 # Database models
│   └── User.ts            # User model with social media fields
├── routes/                 # API route definitions
│   ├── authRoutes.ts      # Authentication routes
│   ├── oauthRoutes.ts     # OAuth routes
│   └── userRoutes.ts      # User profile routes
├── services/               # External services
│   └── emailService.ts    # Email sending
├── types/                  # TypeScript type definitions
│   └── index.ts           # Shared types & interfaces
├── utils/                  # Utility functions
│   └── jwt.ts             # JWT token management
└── server.ts               # Application entry point
```

## Architecture Patterns

### 1. MVC (Model-View-Controller)
- **Models**: Database schemas and business entities
- **Controllers**: Business logic and request handling
- **Routes**: API endpoint definitions (replaces Views)

### 2. Middleware Chain
```
Request → Security Headers → Request ID → CORS → Body Parser → Logger
→ Routes → Auth → Validation → Controller → Error Handler → Response
```

### 3. Error Handling
- Custom `AppError` class with status codes
- Centralized error handling middleware
- Mongoose validation error mapping
- Development vs Production error responses

### 4. Type Safety
- Strict TypeScript interfaces
- Request/Response type definitions
- Database model types
- API response standardization

## API Endpoints

### Health
- `GET /health` - Server health check

### Authentication
- `POST /api/auth/signup` - User registration
- `POST /api/auth/signin` - User login
- `GET /api/auth/verify-email/:token` - Email verification
- `POST /api/auth/resend-verification` - Resend verification email
- `POST /api/auth/forgot-password` - Request password reset
- `POST /api/auth/reset-password` - Reset password with token
- `POST /api/auth/logout` - User logout (Protected)
- `GET /api/auth/me` - Get current user (Protected)

### OAuth
- `POST /api/oauth/google` - Google authentication
- `POST /api/oauth/github` - GitHub authentication
- `GET /api/oauth/github/url` - Get GitHub OAuth URL

### User Profile
- `GET /api/user/profile` - Get user profile (Protected)
- `PUT /api/user/profile` - Update user profile (Protected)
- `DELETE /api/user/profile` - Delete account (Protected)

## User Model

### Core Fields
- `name`: User's full name
- `email`: Unique email address
- `password`: Hashed password (OAuth users don't have this)
- `picture`: Profile picture URL
- `bio`: User biography (max 500 chars)
- `provider`: 'local' | 'google' | 'github'
- `emailVerified`: Email verification status

### Social Media Fields
- `website`: Personal website URL
- `twitter`: Twitter/X handle
- `instagram`: Instagram handle
- `linkedin`: LinkedIn profile URL
- `youtube`: YouTube channel URL
- `tiktok`: TikTok handle
- `facebook`: Facebook profile URL

### Metadata
- `useCase`: User's primary use case
- `teamSize`: Team size category
- `createdAt`: Account creation timestamp
- `updatedAt`: Last update timestamp

## Middleware

### Security Middleware
- **securityHeaders**: Adds security headers (X-Frame-Options, X-Content-Type-Options, etc.)
- **requestId**: Adds unique ID to each request
- **CORS**: Configures cross-origin resource sharing

### Authentication Middleware
- **protect**: Verifies JWT token and attaches user to request
- **requireEmailVerification**: Ensures email is verified
- **optionalAuth**: Attaches user if token exists (doesn't fail if missing)

### Validation Middleware
- **signupValidation**: Validates signup data
- **signinValidation**: Validates signin data
- **emailValidation**: Validates email format
- **resetPasswordValidation**: Validates password reset data

### Logging Middleware
- **requestLogger**: Logs incoming requests and responses
- **rateLimitLogger**: Logs rate limit violations

### Error Handling Middleware
- **errorHandler**: Global error handler with custom error types
- **notFound**: 404 handler for undefined routes
- **asyncHandler**: Wraps async functions to catch errors

## Type Definitions

### API Types
```typescript
interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: ValidationError[];
}

interface ValidationError {
  field: string;
  message: string;
}
```

### User Types
```typescript
interface UserProfileUpdate {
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
```

### Auth Types
```typescript
interface SignupData {
  name: string;
  email: string;
  password: string;
  useCase?: string;
  teamSize?: string;
}

interface SigninData {
  email: string;
  password: string;
}
```

## Best Practices

### Controllers
- ✅ Single Responsibility Principle
- ✅ Proper error handling with try-catch
- ✅ Type-safe request/response handling
- ✅ Clear success/error responses
- ✅ Input validation before processing

### Routes
- ✅ Grouped by feature (auth, user, oauth)
- ✅ Middleware applied in correct order
- ✅ Protected routes use auth middleware
- ✅ Public routes clearly separated

### Middleware
- ✅ Reusable and composable
- ✅ Next() called properly
- ✅ Error handling in all middleware
- ✅ Type-safe implementations

### Error Handling
- ✅ Centralized error handler
- ✅ Custom error classes
- ✅ Proper HTTP status codes
- ✅ Development vs Production modes
- ✅ Validation error mapping

## Environment Variables

Required environment variables:
```
NODE_ENV=development
PORT=8000
MONGODB_URI=mongodb://localhost:27017/opus
JWT_SECRET=your-secret-key
JWT_EXPIRE=7d
FRONTEND_URL=http://localhost:3000
```

## Security Features

1. **Password Hashing**: bcrypt with salt rounds = 12
2. **JWT Authentication**: Secure token-based auth
3. **Email Verification**: Required for sensitive operations
4. **Security Headers**: XSS protection, clickjacking prevention
5. **CORS Configuration**: Restricted origins
6. **Rate Limiting**: (Ready to implement)
7. **Input Validation**: Express-validator middleware
8. **Error Sanitization**: Different errors for dev/prod

## Future Enhancements

- [ ] Rate limiting middleware
- [ ] API versioning
- [ ] Caching layer (Redis)
- [ ] File upload handling
- [ ] WebSocket support
- [ ] API documentation (Swagger)
- [ ] Unit & integration tests
- [ ] Performance monitoring
- [ ] Audit logging
