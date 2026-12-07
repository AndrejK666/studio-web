/**
 * The icons a label may carry (`lucide:<name>`, ADR-0084 §1) that a screen can
 * draw: a curated set, imported statically (no runtime icon fetch). A label
 * whose icon is outside the set keeps it, and its chip draws without a glyph.
 */

import React from 'react';
import {
  Archive,
  Ban,
  Bookmark,
  Briefcase,
  Bug,
  Building2,
  Calendar,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Eye,
  FileText,
  Flag,
  Flame,
  Gem,
  Globe,
  Heart,
  Hourglass,
  Lightbulb,
  Lock,
  Rocket,
  Scale,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Target,
  TriangleAlert,
  User,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Readonly<Record<string, LucideIcon>> = {
  tag: Tag,
  flag: Flag,
  star: Star,
  bookmark: Bookmark,
  'circle-alert': CircleAlert,
  'triangle-alert': TriangleAlert,
  'circle-check': CircleCheck,
  'circle-x': CircleX,
  ban: Ban,
  shield: Shield,
  'shield-alert': ShieldAlert,
  'shield-check': ShieldCheck,
  lock: Lock,
  eye: Eye,
  clock: Clock,
  hourglass: Hourglass,
  calendar: Calendar,
  zap: Zap,
  flame: Flame,
  bug: Bug,
  target: Target,
  rocket: Rocket,
  lightbulb: Lightbulb,
  sparkles: Sparkles,
  heart: Heart,
  gem: Gem,
  user: User,
  users: Users,
  'building-2': Building2,
  briefcase: Briefcase,
  'file-text': FileText,
  archive: Archive,
  scale: Scale,
  globe: Globe,
};

/** The icon values the editor offers, in its grid's order. */
export const LABEL_ICONS: readonly string[] = Object.keys(ICONS).map((name) => `lucide:${name}`);

/** Whether `icon` (`lucide:<name>`) is one a screen can draw. */
export function isDrawnLabelIcon(icon: string | null | undefined): boolean {
  return !!icon && icon.startsWith('lucide:') && icon.slice('lucide:'.length) in ICONS;
}

/** A label's glyph, decorative; nothing for an icon outside the set. */
export const LabelIcon: React.FC<{ icon: string | null | undefined; size?: number; className?: string }> = ({
  icon,
  size = 12,
  className,
}) => {
  if (!isDrawnLabelIcon(icon)) return null;
  const Icon = ICONS[icon!.slice('lucide:'.length)];
  return <Icon size={size} aria-hidden="true" className={className} data-label-icon={icon} />;
};
