import { z } from 'zod';

// URL validation regex
const urlRegex = /^(https?:\/\/)?([\da-z\.-]+)\.([a-z\.]{2,6})([\/\w \.-]*)*\/?$/;

// Social media handle regex (no @ symbol)
const handleRegex = /^[a-zA-Z0-9_]{1,50}$/;

export const profileSchema = z.object({
  name: z
    .string()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must not exceed 100 characters')
    .trim(),

  email: z
    .string()
    .email('Invalid email address')
    .readonly(),

  bio: z
    .string()
    .max(500, 'Bio must not exceed 500 characters')
    .optional()
    .or(z.literal('')),

  website: z
    .string()
    .regex(urlRegex, 'Invalid website URL')
    .optional()
    .or(z.literal('')),

  twitter: z
    .string()
    .regex(handleRegex, 'Invalid Twitter handle (letters, numbers, underscore only)')
    .max(15, 'Twitter handle too long')
    .optional()
    .or(z.literal('')),

  instagram: z
    .string()
    .regex(handleRegex, 'Invalid Instagram handle (letters, numbers, underscore only)')
    .max(30, 'Instagram handle too long')
    .optional()
    .or(z.literal('')),

  linkedin: z
    .string()
    .max(200, 'LinkedIn URL too long')
    .optional()
    .or(z.literal('')),

  youtube: z
    .string()
    .max(200, 'YouTube URL too long')
    .optional()
    .or(z.literal('')),

  tiktok: z
    .string()
    .regex(handleRegex, 'Invalid TikTok handle (letters, numbers, underscore only)')
    .max(24, 'TikTok handle too long')
    .optional()
    .or(z.literal('')),

  facebook: z
    .string()
    .max(200, 'Facebook URL too long')
    .optional()
    .or(z.literal('')),
});

export type ProfileFormData = z.infer<typeof profileSchema>;
