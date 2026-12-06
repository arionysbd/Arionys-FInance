import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/db';
import Subsidiary from '@/models/Subsidiary';
import Account from '@/models/Account';
import Transaction from '@/models/Transaction';
import AuditLog from '@/models/AuditLog';
import { getAuthUser, unauthorized, forbidden } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { ENTITY_CODE_PATTERN } from '@/lib/entities';
import { pickSubsidiaryFields, validateSubsidiaryFields, findDuplicateSubsidiary } from '@/lib/subsidiaries';

const notFound = () => NextResponse.json({ success: false, message: 'Subsidiary not found.' }, { status: 404 });

/** Loads a subsidiary of the caller's company, after checking access. Returns { authUser, subsidiary } or { response }. */
async function load(req, params) {
  await dbConnect();
  const authUser = await getAuthUser(req);
  if (!authUser) return { response: unauthorized() };
  if (!hasPermission(authUser, 'subsidiaries')) return { response: forbidden('You do not have access to manage subsidiaries.') };

  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return { response: notFound() };
  const subsidiary = await Subsidiary.findOne({ _id: id, companyId: authUser.companyId });
  if (!subsidiary) return { response: notFound() };
  return { authUser, subsidiary };
}

const audit = (req, authUser, subsidiary, action, label, oldValue = null, newValue = null) => AuditLog.create({
  companyId: authUser.companyId,
  userId: authUser._id,
  actorName: authUser.name,
  action,
  entity: 'subsidiary',
  entityId: subsidiary._id,
  entityLabel: label,
  oldValue,
  newValue,
  ipAddress: req.headers.get('x-forwarded-for') || '',
  userAgent: req.headers.get('user-agent') || '',
});

// GET /api/subsidiaries/[id]
export async function GET(req, { params }) {
  try {
    const { response, subsidiary } = await load(req, params);
    if (response) return response;
    await subsidiary.populate('createdBy', 'name');
    return NextResponse.json({ success: true, data: subsidiary });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

// PATCH /api/subsidiaries/[id]: edit details, or change status ('active' | 'inactive')
export async function PATCH(req, { params }) {
  try {
    const { response, authUser, subsidiary } = await load(req, params);
    if (response) return response;

    const body = await req.json();
    const fields = pickSubsidiaryFields(body);

    const invalid = validateSubsidiaryFields(fields);
    if (invalid) return NextResponse.json({ success: false, message: invalid }, { status: 400 });
    if (fields.code !== undefined && !ENTITY_CODE_PATTERN.test(fields.code)) {
      return NextResponse.json({ success: false, message: 'Code must be 2–12 letters, numbers or dashes.' }, { status: 400 });
    }
    if (body.status !== undefined) {
      if (!['active', 'inactive'].includes(body.status)) {
        return NextResponse.json({ success: false, message: 'Status must be active or inactive.' }, { status: 400 });
      }
      fields.status = body.status;
    }

    const duplicate = await findDuplicateSubsidiary(authUser.companyId, {
      name: fields.name !== subsidiary.name ? fields.name : undefined,
      code: fields.code !== subsidiary.code ? fields.code : undefined,
    }, subsidiary._id);
    if (duplicate) return NextResponse.json({ success: false, message: duplicate }, { status: 409 });

    // Record only what actually changed
    const oldValue = {};
    const newValue = {};
    for (const [key, value] of Object.entries(fields)) {
      const before = subsidiary[key] instanceof Date ? subsidiary[key].toISOString() : subsidiary[key];
      const after = value instanceof Date ? value.toISOString() : value;
      if (String(before ?? '') !== String(after ?? '')) {
        oldValue[key] = before ?? null;
        newValue[key] = after ?? null;
      }
    }
    if (Object.keys(newValue).length === 0) {
      return NextResponse.json({ success: true, data: subsidiary, message: 'No changes.' });
    }

    subsidiary.set(fields);
    await subsidiary.save();

    const statusChanged = 'status' in newValue;
    const action = statusChanged
      ? (fields.status === 'active' ? 'activated_subsidiary' : 'deactivated_subsidiary')
      : 'updated_subsidiary';
    const label = statusChanged
      ? `Subsidiary ${subsidiary.name} ${fields.status === 'active' ? 'activated' : 'deactivated'}`
      : `Subsidiary ${subsidiary.name} updated (${Object.keys(newValue).join(', ')})`;
    await audit(req, authUser, subsidiary, action, label, oldValue, newValue);

    return NextResponse.json({ success: true, data: subsidiary, message: 'Subsidiary updated.' });
  } catch (error) {
    if (error.code === 11000) {
      return NextResponse.json({ success: false, message: 'A subsidiary with this code already exists.' }, { status: 409 });
    }
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}

// DELETE /api/subsidiaries/[id]: only for subsidiaries with no books yet; otherwise deactivate them
export async function DELETE(req, { params }) {
  try {
    const { response, authUser, subsidiary } = await load(req, params);
    if (response) return response;

    const [transactions, accounts] = await Promise.all([
      Transaction.countDocuments({ companyId: authUser.companyId, subsidiaryId: subsidiary._id }),
      Account.countDocuments({ companyId: authUser.companyId, subsidiaryId: subsidiary._id }),
    ]);
    if (transactions > 0 || accounts > 0) {
      const parts = [
        transactions ? `${transactions} transaction${transactions === 1 ? '' : 's'}` : null,
        accounts ? `${accounts} account${accounts === 1 ? '' : 's'}` : null,
      ].filter(Boolean).join(' and ');
      return NextResponse.json({
        success: false,
        message: `${subsidiary.name} has ${parts} and can't be deleted. Deactivate it instead to keep its history.`,
      }, { status: 409 });
    }

    await subsidiary.deleteOne();
    await audit(req, authUser, subsidiary, 'deleted_subsidiary', `Subsidiary ${subsidiary.name} (${subsidiary.code}) deleted`,
      { name: subsidiary.name, code: subsidiary.code }, null);

    return NextResponse.json({ success: true, message: 'Subsidiary deleted.' });
  } catch (error) {
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}
