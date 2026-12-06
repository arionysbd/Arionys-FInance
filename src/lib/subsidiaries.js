// Input handling shared by the subsidiary create/update routes.
import Subsidiary from '@/models/Subsidiary';

const TEXT_FIELDS = ['name', 'code', 'legalName', 'industry', 'description', 'registrationNo', 'taxNo', 'email', 'phone', 'address', 'country', 'currency'];
const CURRENCIES = ['BDT', 'USD', 'EUR', 'GBP'];

/** Keeps only editable fields from a request body, trimmed and normalized. Missing keys stay absent. */
export function pickSubsidiaryFields(body = {}) {
  const fields = {};
  for (const key of TEXT_FIELDS) {
    if (body[key] !== undefined && body[key] !== null) fields[key] = String(body[key]).trim();
  }
  if (fields.code !== undefined) fields.code = fields.code.toUpperCase().replace(/\s+/g, '-');
  if (fields.email !== undefined) fields.email = fields.email.toLowerCase();

  if (body.ownershipPercent !== undefined && body.ownershipPercent !== '') {
    fields.ownershipPercent = Number(body.ownershipPercent);
  }
  if (body.incorporationDate !== undefined) {
    fields.incorporationDate = body.incorporationDate ? new Date(body.incorporationDate) : null;
  }
  return fields;
}

/** Returns an error message for invalid values, or null. */
export function validateSubsidiaryFields(fields) {
  if (fields.name !== undefined && !fields.name) return 'Subsidiary name is required.';
  if (fields.name && fields.name.length > 120) return 'Name must be 120 characters or fewer.';
  if (fields.ownershipPercent !== undefined) {
    const p = fields.ownershipPercent;
    if (!Number.isFinite(p) || p <= 0 || p > 100) return 'Ownership must be between 0 and 100%.';
  }
  if (fields.incorporationDate && Number.isNaN(fields.incorporationDate.getTime())) return 'Incorporation date is invalid.';
  if (fields.incorporationDate && fields.incorporationDate > new Date()) return 'Incorporation date cannot be in the future.';
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) return 'Email address is invalid.';
  if (fields.currency && !CURRENCIES.includes(fields.currency)) return 'Unsupported currency.';
  if (fields.description && fields.description.length > 1000) return 'Description must be 1000 characters or fewer.';
  return null;
}

/** Name and code must be unique in the group (name compared case-insensitively). Returns a message or null. */
export async function findDuplicateSubsidiary(companyId, { name, code }, excludeId = null) {
  const exclude = excludeId ? { _id: { $ne: excludeId } } : {};
  if (code && await Subsidiary.exists({ companyId, code, ...exclude })) {
    return `The code ${code} is already used by another subsidiary.`;
  }
  if (name) {
    const safe = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (await Subsidiary.exists({ companyId, name: { $regex: `^${safe}$`, $options: 'i' }, ...exclude })) {
      return `A subsidiary named ${name} already exists.`;
    }
  }
  return null;
}
