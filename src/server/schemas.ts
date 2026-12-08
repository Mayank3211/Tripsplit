import { z } from 'zod';

export const nameSchema = z.string().trim().min(1, 'Enter a name.').max(60, 'That name is too long.');

export const codeSchema = z
  .string()
  .trim()
  .min(4, 'Invite codes are 8 characters.')
  .max(12, 'Invite codes are 8 characters.');

const categoryEnum = z.enum(['stay', 'food', 'transport', 'activities', 'shopping', 'other']);
const splitEnum = z.enum(['equal', 'exact']);
const reasonEnum = z.enum(['auto', 'override', 'assigned_placeholder']);
const modeEnum = z.enum(['car', 'bus', 'train', 'flight', 'bike', 'walking']);

export const createTripSchema = z.object({
  name: z.string().trim().min(1, 'Give the trip a name.').max(80),
  displayName: nameSchema,
  origin: z.string().trim().min(1, 'Where does it start?').max(60),
  destination: z.string().trim().min(1, 'Where does it end?').max(60),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a start date.'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick an end date.'),
  firstMode: modeEnum.default('car'),
  timezone: z.string().min(1).default('Asia/Kolkata'),
});

export const joinTripSchema = z.object({
  code: codeSchema,
  displayName: nameSchema,
});

export const claimSchema = z.object({
  memberId: z.string().uuid(),
  code: codeSchema,
  displayName: nameSchema.optional(),
});

export const saveExpenseSchema = z.object({
  tripId: z.string().uuid(),
  expenseId: z.string().uuid().nullable().optional(),
  expectedVersion: z.number().int().nonnegative().nullable().optional(),
  title: z.string().trim().min(1, 'Give the expense a title.').max(120),
  amountPaise: z.string().regex(/^\d+$/),
  category: categoryEnum,
  expenseAt: z.string().min(1),
  paidBy: z.string().uuid(),
  splitType: splitEnum,
  isFixed: z.boolean(),
  notes: z.string().trim().max(500).nullable().optional(),
  shares: z
    .array(
      z.object({
        memberId: z.string().uuid(),
        sharePaise: z.string().regex(/^\d+$/),
        inclusionReason: reasonEnum,
      }),
    )
    .min(1, 'Select at least one participant.'),
});

export const stopSchema = z
  .object({
    tripId: z.string().uuid(),
    afterStopId: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(1, 'Give the stop a name.').max(80),
    arrivalAt: z.string().min(1).nullable().optional(),
    departureAt: z.string().min(1).nullable().optional(),
    notes: z.string().trim().max(400).nullable().optional(),
    mode: modeEnum.nullable().optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })
  .refine((v) => (v.lat == null) === (v.lng == null), {
    message: 'Latitude and longitude must be provided together.',
    path: ['lat'],
  });

export const updateStopSchema = z
  .object({
    stopId: z.string().uuid(),
    name: z.string().trim().min(1, 'Give the stop a name.').max(80),
    arrivalAt: z.string().min(1).nullable().optional(),
    departureAt: z.string().min(1).nullable().optional(),
    notes: z.string().trim().max(400).nullable().optional(),
    mode: modeEnum.nullable().optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })
  .refine((v) => (v.lat == null) === (v.lng == null), {
    message: 'Latitude and longitude must be provided together.',
    path: ['lat'],
  });

export const settingsSchema = z.object({
  tripId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().length(3),
  timezone: z.string().min(1),
  expectedVersion: z.number().int().nonnegative(),
});

export const settlementSchema = z.object({
  tripId: z.string().uuid(),
  fromMember: z.string().uuid(),
  toMember: z.string().uuid(),
  amountPaise: z.string().regex(/^\d+$/),
  note: z.string().trim().max(200).nullable().optional(),
});

/* -------------------------------------------------------------------------- */
/* Packing                                                                    */
/* -------------------------------------------------------------------------- */

const packingCategoryEnum = z.enum([
  'clothing',
  'toiletries',
  'documents',
  'electronics',
  'medicines',
  'essentials',
]);

export const packingItemSchema = z.object({
  tripId: z.string().uuid(),
  title: z.string().trim().min(1, 'Give the item a name.').max(120),
  category: packingCategoryEnum,
  assignedMemberId: z.string().uuid().nullable().optional(),
});

export const packingUpdateSchema = z.object({
  tripId: z.string().uuid(),
  itemId: z.string().uuid(),
  title: z.string().trim().min(1, 'Give the item a name.').max(120),
  category: packingCategoryEnum,
  assignedMemberId: z.string().uuid().nullable().optional(),
  expectedVersion: z.number().int().nonnegative(),
});

export const packingToggleSchema = z.object({
  tripId: z.string().uuid(),
  itemId: z.string().uuid(),
  packed: z.boolean(),
  expectedVersion: z.number().int().nonnegative(),
});

export const packingDeleteSchema = z.object({
  tripId: z.string().uuid(),
  itemId: z.string().uuid(),
  expectedVersion: z.number().int().nonnegative(),
});

/* -------------------------------------------------------------------------- */
/* Polls                                                                      */
/* -------------------------------------------------------------------------- */

export const pollCreateSchema = z
  .object({
    tripId: z.string().uuid(),
    question: z.string().trim().min(3, 'Ask a real question.').max(200),
    options: z
      .array(z.string().trim().min(1, 'Options cannot be blank.').max(80))
      .min(2, 'Add at least two options.')
      .max(10, 'Ten options is the maximum.'),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.options.forEach((option, index) => {
      const key = option.toLocaleLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Each option must be different.',
          path: ['options', index],
        });
      }
      seen.add(key);
    });
  });

export const voteSchema = z.object({
  tripId: z.string().uuid(),
  pollId: z.string().uuid(),
  optionId: z.string().uuid(),
});

export const closePollSchema = z.object({
  tripId: z.string().uuid(),
  pollId: z.string().uuid(),
});
