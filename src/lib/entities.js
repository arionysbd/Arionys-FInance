// Server-side helpers for the group structure: the parent company plus its subsidiaries.
//
// Every transaction and account carries `subsidiaryId`: the subsidiary it belongs to, or null
// for the parent company. Read APIs accept an `entity` query param:
//   'all' (default) = consolidated group view
//   'parent'        = the parent company's own books
//   <subsidiaryId>  = one subsidiary's books
import mongoose from 'mongoose';
import Subsidiary from '@/models/Subsidiary';
import Transaction from '@/models/Transaction';

export const ALL_ENTITIES = 'all';
export const PARENT_ENTITY = 'parent';

/** True when two subsidiary ids refer to the same entity (null/undefined/'' all mean the parent). */
export const sameEntity = (a, b) => String(a?._id || a || '') === String(b?._id || b || '');

/**
 * Turns the `entity` query param into a Mongo filter on `subsidiaryId`.
 * Returns { filter, scope, subsidiary } or { error, status } for an unknown/foreign subsidiary.
 */
export async function resolveEntityScope(entity, companyId) {
  if (!entity || entity === ALL_ENTITIES) return { filter: {}, scope: ALL_ENTITIES, subsidiary: null };
  // { subsidiaryId: null } also matches records created before subsidiaries existed
  if (entity === PARENT_ENTITY) return { filter: { subsidiaryId: null }, scope: PARENT_ENTITY, subsidiary: null };
  if (!mongoose.isValidObjectId(entity)) return { error: 'Unknown entity.', status: 400 };

  const subsidiary = await Subsidiary.findOne({ _id: entity, companyId }).select('name code status').lean();
  if (!subsidiary) return { error: 'Subsidiary not found.', status: 404 };
  // Aggregations don't cast strings, so always hand back a real ObjectId
  return { filter: { subsidiaryId: subsidiary._id }, scope: 'subsidiary', subsidiary };
}

/**
 * Resolves the entity a new record is posted to.
 * Returns { subsidiaryId, subsidiary } (subsidiaryId null = parent) or { error, status }.
 */
export async function resolvePostingEntity(value, companyId, { requireActive = true } = {}) {
  if (!value || value === PARENT_ENTITY) return { subsidiaryId: null, subsidiary: null };
  if (!mongoose.isValidObjectId(value)) return { error: 'Subsidiary not found.', status: 404 };

  const subsidiary = await Subsidiary.findOne({ _id: value, companyId }).select('name code status').lean();
  if (!subsidiary) return { error: 'Subsidiary not found.', status: 404 };
  if (requireActive && subsidiary.status !== 'active') {
    return { error: `${subsidiary.name} is inactive and cannot receive new postings.`, status: 400 };
  }
  return { subsidiaryId: subsidiary._id, subsidiary };
}

/**
 * Running balance of every account in the company, from approved transactions.
 * Computed company-wide on purpose: an intercompany transfer posted by one entity
 * still moves money into another entity's account.
 * @returns {Promise<Record<string, number>>} accountId -> balance
 */
export async function getAccountBalances(companyId) {
  const movements = await Transaction.aggregate([
    { $match: { companyId: new mongoose.Types.ObjectId(String(companyId)), status: 'approved' } },
    {
      $project: {
        amount: 1,
        entries: {
          $switch: {
            branches: [
              { case: { $in: ['$type', ['revenue', 'investment', 'loan_repayment']] }, then: [{ acc: '$account', sign: 1 }] },
              { case: { $in: ['$type', ['expense', 'loan_disbursement']] }, then: [{ acc: '$account', sign: -1 }] },
              { case: { $eq: ['$type', 'transfer'] }, then: [{ acc: '$account', sign: -1 }, { acc: '$toAccount', sign: 1 }] },
            ],
            default: [],
          },
        },
      },
    },
    { $unwind: '$entries' },
    { $group: { _id: '$entries.acc', balance: { $sum: { $multiply: ['$amount', '$entries.sign'] } } } },
  ]);
  return Object.fromEntries(movements.map(m => [String(m._id), m.balance]));
}

export { suggestEntityCode, ENTITY_CODE_PATTERN } from '@/lib/entityCode';
