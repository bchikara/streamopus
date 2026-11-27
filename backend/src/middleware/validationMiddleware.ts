import type { Request, Response, NextFunction } from 'express';
import { body, validationResult } from 'express-validator';
import { canonicalEmail } from '../utils/authRules';

/** Ends the chain with the first validation message; the validator arrays only collect errors. */
export function rejectInvalid(req: Request, res: Response, next: NextFunction): void {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const first = errors.array()[0];
    res.status(400).json({ success: false, message: String(first?.msg ?? 'Check the form and try again'), errors: errors.array() });
    return;
  }
  next();
}

// Signup validation
/**
 * Passwords: 8+ characters with upper, lower and a number (as before), at
 * most 72 bytes (bcrypt ignores anything after that, so a longer one would
 * only seem stronger), not one of the passwords attackers try first, and not
 * the email's own name.
 */
const COMMON = new Set(['password', 'password1', 'password123', 'passw0rd', 'qwerty123', 'qwertyuiop', 'iloveyou1', 'welcome1', 'welcome123', 'letmein1', 'abc12345', 'admin123', 'changeme1', 'football1', 'baseball1', 'sunshine1', 'princess1', 'dragon123', 'monkey123', 'trustno1', 'superman1', 'starwars1', 'p@ssw0rd', 'p@ssword1', 'zaq12wsx', '1qaz2wsx', 'qazwsx123', 'asdfghjkl1', 'test1234', 'temp1234']);

const strongPassword = (field: string) => body(field)
  .isString()
  .withMessage('Password is required')
  .notEmpty()
  .withMessage('Password is required')
  .isLength({ min: 8 })
  .withMessage('Password must be at least 8 characters')
  .custom((v: string) => Buffer.byteLength(v, 'utf8') <= 72)
  .withMessage('Password must be at most 72 characters')
  .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
  .withMessage('Password must contain at least one uppercase letter, one lowercase letter, and one number')
  .custom((v: string) => !COMMON.has(v.toLowerCase()))
  .withMessage('That password is one of the first ones attackers try. Pick another.')
  .custom((v: string, { req }) => {
    const name = String((req.body as { email?: unknown })?.email ?? '').split('@')[0].toLowerCase();
    return !(name.length >= 4 && v.toLowerCase().includes(name));
  })
  .withMessage('Your password should not contain your email name.');

export const signupValidation = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Name is required')
    .isLength({ min: 2, max: 50 })
    .withMessage('Name must be between 2 and 50 characters'),

  body('email')
    .isString()
    .withMessage('Email is required')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email')
    .customSanitizer((v: string) => canonicalEmail(v)),

  strongPassword('password'),

  body('useCase')
    .optional()
    .isIn(['podcasting', 'gaming', 'education', 'business', 'content', 'other'])
    .withMessage('Invalid use case'),

  body('teamSize')
    .optional()
    .isIn(['solo', '2-5', '6-10', '11-50', '50+'])
    .withMessage('Invalid team size'),
];

// Signin validation
export const signinValidation = [
  body('email')
    .isString()
    .withMessage('Email is required')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email')
    .customSanitizer((v: string) => canonicalEmail(v)),

  body('password')
    .isString()
    .withMessage('Password is required')
    .notEmpty()
    .withMessage('Password is required'),
];

// Email validation
export const emailValidation = [
  body('email')
    .isString()
    .withMessage('Email is required')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email')
    .customSanitizer((v: string) => canonicalEmail(v)),
];

/** Adding a password to a Google/GitHub-only account: same rules as sign-up. */
export const addPasswordValidation = [strongPassword('password')];

// Reset password validation
export const resetPasswordValidation = [
  body('token')
    .isString()
    .withMessage('Reset token is required')
    .isLength({ min: 10, max: 2000 })
    .withMessage('Reset token is required'),

  strongPassword('password'),
];
