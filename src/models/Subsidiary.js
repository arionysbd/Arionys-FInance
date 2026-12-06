import mongoose from 'mongoose';

// A subsidiary is a separate legal entity owned by the parent company (the tenant).
// It shares the parent's workspace and users, but its transactions and bank accounts are
// tagged with its id so each entity has its own books, and the parent sees a consolidated view.
// Records with no subsidiaryId belong to the parent company itself.
const subsidiarySchema = new mongoose.Schema({
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Company',
    required: true,
    index: true,
  },

  // Identity
  name: { type: String, required: true, trim: true, maxlength: 120 },
  // Short unique code used on reports and badges, e.g. "ATL"
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 12 },
  legalName: { type: String, trim: true, default: '' },
  industry: { type: String, trim: true, default: '' },
  description: { type: String, trim: true, default: '', maxlength: 1000 },

  // Legal & ownership
  registrationNo: { type: String, trim: true, default: '' },
  taxNo: { type: String, trim: true, default: '' },
  incorporationDate: { type: Date, default: null },
  // Share of the subsidiary held by the parent company
  ownershipPercent: { type: Number, min: 0, max: 100, default: 100 },

  // Contact & localization
  email: { type: String, trim: true, lowercase: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  address: { type: String, trim: true, default: '' },
  country: { type: String, trim: true, default: 'Bangladesh' },
  currency: { type: String, trim: true, default: 'BDT' },

  // Inactive subsidiaries keep their history but can't receive new postings
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },

  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
}, {
  timestamps: true,
});

// Codes are unique within a group
subsidiarySchema.index({ companyId: 1, code: 1 }, { unique: true });

delete mongoose.models['Subsidiary'];
export default mongoose.model('Subsidiary', subsidiarySchema);
