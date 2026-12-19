import type { Metadata } from 'next';
import { ContactPage } from '@/components/tape/ContactPage';

export const metadata: Metadata = { title: 'Contact: Cue', description: 'Questions about Cue, plans for your team or press: send a message and a person reads it.' };

export default function Contact() {
  return <ContactPage />;
}
