'use client';

import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Globe, Twitter, Instagram, Linkedin, Youtube, Facebook, Music2,
  AtSign, Lock, Pencil, Save, Loader2, AlertTriangle,
} from 'lucide-react';
import { DashboardShell, Card, CardHeader, Button, Field, Input, Textarea, Avatar } from '@/components/cue';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useToast } from '@/contexts/ToastContext';
import { profileSchema, type ProfileFormData } from '@/lib/validations/profile';

export default function ProfilePage() {
  const { user, updateProfile: updateUserProfile } = useUserProfile();
  const { showToast } = useToast();

  const {
    register,
    handleSubmit: handleFormSubmit,
    formState: { errors, isSubmitting },
    reset,
    watch,
  } = useForm<ProfileFormData>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: '',
      email: '',
      bio: '',
      website: '',
      twitter: '',
      instagram: '',
      linkedin: '',
      youtube: '',
      tiktok: '',
      facebook: '',
    },
  });

  const [isHoveringAvatar, setIsHoveringAvatar] = useState(false);

  // Watch form values for reactive updates
  const formValues = watch();

  // Load user data when component mounts or user changes
  useEffect(() => {
    if (user) {
      reset({
        name: user.name || '',
        email: user.email || '',
        bio: user.bio || '',
        website: user.socialLinks?.website || '',
        twitter: user.socialLinks?.twitter || '',
        instagram: user.socialLinks?.instagram || '',
        linkedin: user.socialLinks?.linkedin || '',
        youtube: user.socialLinks?.youtube || '',
        tiktok: user.socialLinks?.tiktok || '',
        facebook: user.socialLinks?.facebook || '',
      });
    }
  }, [user, reset]);

  const onSubmit = async (data: ProfileFormData) => {
    try {
      await updateUserProfile({
        name: data.name,
        bio: data.bio,
        website: data.website,
        twitter: data.twitter,
        instagram: data.instagram,
        linkedin: data.linkedin,
        youtube: data.youtube,
        tiktok: data.tiktok,
        facebook: data.facebook,
      });
      showToast('success', 'Profile updated successfully!');
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update profile';
      showToast('error', message);
    }
  };

  const handleAvatarClick = () => {

    showToast('info', 'Avatar upload coming soon!');
  };

  const avatarName = formValues.name || user?.name || 'User';

  return (
    <DashboardShell title="Profile">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="mx-auto max-w-3xl"
      >
        <form onSubmit={handleFormSubmit(onSubmit)}>
          <Card>
            <CardHeader title="Profile" />
            <div className="space-y-8 p-6 sm:p-8">
              {/* Avatar Section */}
              <div>
                <label className="mb-4 block text-sm font-medium text-cue-muted">
                  Profile Picture
                </label>
                <div className="flex items-center gap-6">
                  <button
                    type="button"
                    className="group relative h-24 w-24 cursor-pointer rounded-full"
                    onMouseEnter={() => setIsHoveringAvatar(true)}
                    onMouseLeave={() => setIsHoveringAvatar(false)}
                    onClick={handleAvatarClick}
                    aria-label="Change profile picture"
                  >
                    <span className={`block transition-opacity duration-200 ${isHoveringAvatar ? 'opacity-0' : 'opacity-100'}`}>
                      <Avatar name={avatarName} size="lg" className="h-24 w-24 text-2xl" />
                    </span>
                    {/* Pencil Icon Overlay */}
                    <motion.div
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{
                        opacity: isHoveringAvatar ? 1 : 0,
                        scale: isHoveringAvatar ? 1 : 0.8
                      }}
                      className="absolute inset-0 flex items-center justify-center rounded-full bg-black/60"
                    >
                      <Pencil className="text-cue-text" size={26} strokeWidth={1.75} />
                    </motion.div>
                  </button>
                  <div className="space-y-1">
                    <p className="text-sm text-cue-muted">
                      Click on your avatar to change
                    </p>
                    <p className="text-xs text-cue-faint">
                      JPG, PNG or GIF. Max size 2MB.
                    </p>
                  </div>
                </div>
              </div>

              {/* Basic Info */}
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <Field label="Full Name" htmlFor="name" error={errors.name?.message}>
                  <Input
                    type="text"
                    id="name"
                    error={!!errors.name}
                    {...register('name')}
                    placeholder="John Doe"
                  />
                </Field>

                <Field label="Email Address" htmlFor="email" hint="Email cannot be changed">
                  <div className="relative">
                    <Input
                      type="email"
                      id="email"
                      disabled
                      {...register('email')}
                      className="pr-10 text-cue-faint"
                      placeholder="john@example.com"
                    />
                    <Lock className="absolute right-3 top-1/2 -translate-y-1/2 text-cue-faint" size={18} />
                  </div>
                </Field>
              </div>

              {/* Bio */}
              <Field
                label="Bio"
                htmlFor="bio"
                error={errors.bio?.message}
                hint="Brief description for your profile. Max 500 characters."
              >
                <Textarea
                  id="bio"
                  rows={4}
                  error={!!errors.bio}
                  {...register('bio')}
                  className="resize-none"
                  placeholder="Tell us about yourself..."
                />
              </Field>

              {/* Social Links */}
              <div>
                <h3 className="mb-4 font-display text-lg font-medium tracking-tight text-cue-text">Social Links</h3>
                <div className="space-y-4">
                  {/* Website */}
                  <Field label="Website" htmlFor="website" error={errors.website?.message}>
                    <div className="relative">
                      <Globe className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-cue-faint" size={18} />
                      <Input
                        type="url"
                        id="website"
                        error={!!errors.website}
                        {...register('website')}
                        className="pl-10"
                        placeholder="https://yourwebsite.com"
                      />
                    </div>
                  </Field>

                  {/* Social Media Grid */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {/* Twitter */}
                    <Field htmlFor="twitter" error={errors.twitter?.message}>
                      <span className="mb-2 flex items-center gap-2 text-sm font-medium text-cue-muted">
                        <Twitter size={16} /> Twitter / X
                      </span>
                      <div className="relative">
                        <AtSign className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-cue-faint" size={16} />
                        <Input
                          type="text"
                          id="twitter"
                          error={!!errors.twitter}
                          {...register('twitter')}
                          className="pl-9"
                          placeholder="username"
                        />
                      </div>
                    </Field>

                    {/* Instagram */}
                    <Field htmlFor="instagram" error={errors.instagram?.message}>
                      <span className="mb-2 flex items-center gap-2 text-sm font-medium text-cue-muted">
                        <Instagram size={16} /> Instagram
                      </span>
                      <div className="relative">
                        <AtSign className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-cue-faint" size={16} />
                        <Input
                          type="text"
                          id="instagram"
                          error={!!errors.instagram}
                          {...register('instagram')}
                          className="pl-9"
                          placeholder="username"
                        />
                      </div>
                    </Field>

                    {/* LinkedIn */}
                    <Field htmlFor="linkedin" error={errors.linkedin?.message}>
                      <span className="mb-2 flex items-center gap-2 text-sm font-medium text-cue-muted">
                        <Linkedin size={16} /> LinkedIn
                      </span>
                      <Input
                        type="text"
                        id="linkedin"
                        error={!!errors.linkedin}
                        {...register('linkedin')}
                        placeholder="linkedin.com/in/username"
                      />
                    </Field>

                    {/* YouTube */}
                    <Field htmlFor="youtube" error={errors.youtube?.message}>
                      <span className="mb-2 flex items-center gap-2 text-sm font-medium text-cue-muted">
                        <Youtube size={16} /> YouTube
                      </span>
                      <Input
                        type="text"
                        id="youtube"
                        error={!!errors.youtube}
                        {...register('youtube')}
                        placeholder="youtube.com/@username"
                      />
                    </Field>

                    {/* TikTok */}
                    <Field htmlFor="tiktok" error={errors.tiktok?.message}>
                      <span className="mb-2 flex items-center gap-2 text-sm font-medium text-cue-muted">
                        <Music2 size={16} /> TikTok
                      </span>
                      <div className="relative">
                        <AtSign className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-cue-faint" size={16} />
                        <Input
                          type="text"
                          id="tiktok"
                          error={!!errors.tiktok}
                          {...register('tiktok')}
                          className="pl-9"
                          placeholder="username"
                        />
                      </div>
                    </Field>

                    {/* Facebook */}
                    <Field htmlFor="facebook" error={errors.facebook?.message}>
                      <span className="mb-2 flex items-center gap-2 text-sm font-medium text-cue-muted">
                        <Facebook size={16} /> Facebook
                      </span>
                      <Input
                        type="text"
                        id="facebook"
                        error={!!errors.facebook}
                        {...register('facebook')}
                        placeholder="facebook.com/username"
                      />
                    </Field>
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between border-t border-white/[0.06] pt-6">
                <Button type="button" variant="ghost" onClick={() => reset()}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      <Save size={16} /> Save Changes
                    </>
                  )}
                </Button>
              </div>
            </div>
          </Card>
        </form>

        {/* Danger Zone */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.2 }}
          className="mt-8"
        >
          <Card className="border-cue-danger/20">
            <div className="p-6">
              <h3 className="mb-2 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-danger">
                <AlertTriangle size={18} /> Danger Zone
              </h3>
              <p className="mb-4 text-sm text-cue-muted">
                Once you delete your account, there is no going back. Please be certain.
              </p>
              <Button type="button" variant="danger" size="sm">
                Delete Account
              </Button>
            </div>
          </Card>
        </motion.div>
      </motion.div>
    </DashboardShell>
  );
}
