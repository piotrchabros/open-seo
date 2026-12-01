import { z } from "zod";

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);

const httpUrl = z
  .url()
  .refine((v) => /^https?:\/\//i.test(v), "Must be an http(s) URL");

export const projectProfileSchema = z.object({
  legalName: text(200),
  street: text(200),
  locality: text(200),
  region: text(200),
  postalCode: text(40),
  phone: text(60),
  logoUrl: httpUrl.nullable(),
  countryCode: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase())
    .nullable(),
  email: z.email().nullable(),
  foundingDate: z
    .string()
    .regex(/^\d{4}(-\d{2}-\d{2})?$/)
    .nullable(),
  sameAs: z.array(httpUrl).max(20),
});

export type ProjectProfile = z.output<typeof projectProfileSchema>;

export const EMPTY_PROJECT_PROFILE: ProjectProfile = {
  legalName: null,
  street: null,
  locality: null,
  region: null,
  postalCode: null,
  phone: null,
  logoUrl: null,
  countryCode: null,
  email: null,
  foundingDate: null,
  sameAs: [],
};

export const projectProfileProjectSchema = z.object({
  projectId: z.string().min(1),
});

export const updateProjectProfileSchema = projectProfileSchema.extend({
  projectId: z.string().min(1),
});
