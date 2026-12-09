// Utility finctions
// cn - class name utility for conditional class names

import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// FORMARTIING UTILITIES

// format number as currency string (Naira)
export function formatCurrency(amount: number | null | undefined): string {
  const safe = Number(amount);
  const value = Number.isFinite(safe) ? safe : 0;
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

// Format date string for display safely
export function formatDate(date?: string | number | Date | null): string {
  if (!date) return "—";
  const d = new Date(date);
  if (isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-NG", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(d);
}

// Format date as relative date e.g yesterday, 2 days ago safely
export function formatRelativeTime(date?: string | number | Date | null): string {
  if (!date) return "Just now";
  const d = new Date(date);
  if (isNaN(d.getTime())) return "Just now";
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return formatDate(d);
}

// build whatsapp deeplink URL with prefilled message
export function buildWhatsAppLink(phone: string, message?: string): string {
  if (!phone) return "#";
  const digits = String(phone).replace(/\D/g, "");
  if (!digits) return "#";
  const formattedPhone = digits.startsWith("0")
    ? `234${digits.slice(1)}`
    : digits;

  const base = `https://wa.me/${formattedPhone}`;
  if (!message) return base;
  return `${base}?text=${encodeURIComponent(message)}`;
}

// Truncate text to specific length
export function truncate(str: string, maxLength: number): string {
  if (str.length <= maxLength) return str;
  return `${str.slice(0, maxLength)}...`;
}

// Generate URL slug from business name
export function generateSlug(text: string): string {
  return text
    .toLocaleLowerCase()
    .replace(/[^a-z0-9\s-]/g, "") // remove special chars
    .replace(/\s+/g, "-") // spaces → hyphens
    .replace(/-+/g, "-") // collapse multiple hyphens
    .replace(/^-|-$/g, ""); // trim leading/trailing hyphens
}

// Get initials from name for avatar fallback
export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase(); // single word, take first 2 letters
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase(); // first letter of first and last word
}
