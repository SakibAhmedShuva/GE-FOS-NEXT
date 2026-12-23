import argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import { db, pool } from './index';
import {
  companyProfiles,
  signatories,
  tncTemplates,
  catalogItems,
  users,
} from './schema';
import { getEnv } from '@/lib/env';

async function seed() {
  const env = getEnv();
  console.log('[seed] Ensuring PostgreSQL extensions (pgcrypto, pg_trgm, vector)...');
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS "pg_trgm"`);
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS "vector"`);

  // 1. AMOGE Company Profile (Banani DOHS — NEVER Gulshan)
  console.log('[seed] Seeding AMOGE company profile...');
  const existingProfile = await db
    .select()
    .from(companyProfiles)
    .where(eq(companyProfiles.isDefault, true))
    .limit(1);

  if (existingProfile.length === 0) {
    await db.insert(companyProfiles).values({
      legalName: 'AMO Green Energy Limited',
      shortName: 'AMOGE',
      addressLine: 'House 101, Masjid Road, DOHS Banani, Dhaka-1212',
      headerPhone: '+88029850836',
      footerPhone: '+880 1781-469951',
      email: 'sales@ge-bd.com',
      website: 'www.ge-bd.com',
      logoUrl: '/assets/amoge_logo.png',
      primaryHex: '#0F4C3A',
      accentHex: '#1E824C',
      defaultFxRate: '122.0000',
      defaultCustomsDutyPct: '35.00',
      defaultVatPct: '7.50',
      defaultAitPct: '5.00',
      isDefault: true,
    });
  } else {
    await db
      .update(companyProfiles)
      .set({
        addressLine: 'House 101, Masjid Road, DOHS Banani, Dhaka-1212',
        headerPhone: '+88029850836',
        footerPhone: '+880 1781-469951',
        email: 'sales@ge-bd.com',
        website: 'www.ge-bd.com',
        logoUrl: '/assets/amoge_logo.png',
        updatedAt: new Date(),
      })
      .where(eq(companyProfiles.id, existingProfile[0]!.id));
  }

  // 2. Signatories (strict image <-> name <-> designation binding)
  console.log('[seed] Seeding signatories (RIF, SHF)...');
  await db
    .insert(signatories)
    .values([
      {
        code: 'RIF',
        fullName: 'Md. Rezwanul Islam',
        designation: 'Manager, Business Development',
        companyLabel: 'AMO Green Energy Limited',
        signatureUrl: '/authorization/Signature_RIF.png',
        defaultDocTypes: ['FO', 'PI', 'CHALLAN', 'DN'],
        isActive: true,
      },
      {
        code: 'SHF',
        fullName: 'S H Fahim',
        designation: 'Head of Business',
        companyLabel: 'AMO Green Energy Limited',
        signatureUrl: '/authorization/Signature_SHF.jpg',
        defaultDocTypes: ['PO', 'WO'],
        isActive: true,
      },
    ])
    .onConflictDoNothing({ target: signatories.code });

  // 3. T&C Templates (Jebel Ali, Dubai fixed spelling; $20,000 LC/TT rule; Local Part terms)
  console.log('[seed] Seeding T&C templates...');
  await db
    .insert(tncTemplates)
    .values([
      {
        docType: 'FO',
        code: 'FO_FOREIGN_LC',
        sectionTitle: 'Terms & Conditions — Foreign Supply (LC at Sight > $20,000)',
        clausesJson: [
          {
            label: 'Price Basis',
            body: 'Prices are quoted in USD on CFR Chittagong / CPT Dhaka Airport basis ex-Jebel Ali, Dubai.',
          },
          {
            label: 'Payment Terms',
            body: '100% Irrevocable Letter of Credit (LC at Sight) opened in favor of the manufacturer/beneficiary for foreign USD orders strictly above USD 20,000.00.',
          },
          {
            label: 'Port of Loading',
            body: 'Jebel Ali, Dubai, United Arab Emirates (or designated airport/port as applicable).',
          },
          {
            label: 'Delivery Lead Time',
            body: '6 to 8 weeks from receipt of technically and commercially acceptable LC at Sight.',
          },
          {
            label: 'Validity',
            body: 'This offer remains valid for 30 days from the date of issuance.',
          },
          {
            label: 'Warranty',
            body: '12 months standard manufacturer warranty against manufacturing defects from the date of Bill of Lading.',
          },
        ],
        paymentScheduleJson: [
          {
            milestone: 'LC Opening',
            percentage: 100,
            description: '100% LC at Sight for Foreign USD Portion (> USD 20,000).',
          },
        ],
        isActive: true,
        version: 1,
      },
      {
        docType: 'FO',
        code: 'FO_FOREIGN_TT',
        sectionTitle: 'Terms & Conditions — Foreign Supply (Advance TT <= $20,000)',
        clausesJson: [
          {
            label: 'Price Basis',
            body: 'Prices are quoted in USD on CFR Chittagong / CPT Dhaka Airport basis ex-Jebel Ali, Dubai.',
          },
          {
            label: 'Payment Terms',
            body: '100% Advance Telegraphic Transfer (Advance TT) for foreign USD orders up to USD 20,000.00.',
          },
          {
            label: 'Port of Loading',
            body: 'Jebel Ali, Dubai, United Arab Emirates (or designated airport/port as applicable).',
          },
          {
            label: 'Delivery Lead Time',
            body: '4 to 6 weeks from receipt of confirmed Advance TT.',
          },
          {
            label: 'Validity',
            body: 'This offer remains valid for 30 days from the date of issuance.',
          },
        ],
        paymentScheduleJson: [
          {
            milestone: 'Advance Payment',
            percentage: 100,
            description: '100% Advance TT prior to shipment (<= USD 20,000).',
          },
        ],
        isActive: true,
        version: 1,
      },
      {
        docType: 'FO',
        code: 'FO_LOCAL_SUPPLY',
        sectionTitle: 'Terms & Conditions — Local Supply Only (BDT)',
        clausesJson: [
          {
            label: 'Payment Terms',
            body: '100% advance before delivery via account payee cheque or bank transfer to AMO Green Energy Limited.',
          },
          {
            label: 'VAT & AIT',
            body: 'Standard VAT (7.5%) and AIT (5.0%) apply as per prevailing Bangladesh NBR rules unless explicitly exempted.',
          },
        ],
        paymentScheduleJson: [
          {
            milestone: 'Advance Payment',
            percentage: 100,
            description: '100% advance before delivery.',
          },
        ],
        isActive: true,
        version: 1,
      },
      {
        docType: 'FO',
        code: 'FO_LOCAL_PART',
        sectionTitle: 'Terms & Conditions — Local Supply & Installation (BDT)',
        clausesJson: [
          {
            label: 'VAT & AIT',
            body: 'Standard VAT (7.5%) and AIT (5.0%) apply as per prevailing Bangladesh NBR rules unless explicitly exempted.',
          },
          {
            label: 'Site Readiness',
            body: 'Client shall provide safe site access, electricity, water, and secure storage at project premises.',
          },
          {
            label: 'Variation',
            body: 'Any additional cable, conduit, or civil work beyond quoted BOQ quantities shall be billed at actuals based on mutually agreed unit rates.',
          },
        ],
        paymentScheduleJson: [
          {
            milestone: 'Advance',
            percentage: 40,
            description: '40% advance along with confirmed Work Order / Purchase Order.',
          },
          {
            milestone: 'Running Bill',
            percentage: 50,
            description: '50% running bill against progress / delivery at project site.',
          },
          {
            milestone: 'Completion',
            percentage: 10,
            description: '10% after completion of the project and handover.',
          },
        ],
        isActive: true,
        version: 1,
      },
      {
        docType: 'PI',
        code: 'PI_STANDARD',
        sectionTitle: 'Proforma Invoice Standard Terms',
        clausesJson: [
          {
            label: 'Price Basis',
            body: 'Ex-Works Jebel Ali, Dubai unless freight charges are explicitly stated.',
          },
          {
            label: 'Country of Origin',
            body: 'UAE / UK / USA as specified per line item.',
          },
          {
            label: 'Payment Terms',
            body: 'LC at Sight for invoice value > USD 20,000.00; Advance TT for invoice value <= USD 20,000.00.',
          },
          {
            label: 'Shipment',
            body: '98 days from the date of TT (or LC as applicable).',
          },
          {
            label: 'Discounts',
            body: 'All commercial discounts are absorbed into net unit rates (zero discount lines shown).',
          },
        ],
        paymentScheduleJson: [],
        isActive: true,
        version: 1,
      },
    ])
    .onConflictDoNothing({ target: tncTemplates.code });

  // 4. Default H.S. Code Catalog Items
  console.log('[seed] Seeding default H.S. code catalog items...');
  await db
    .insert(catalogItems)
    .values([
      {
        itemCode: 'NF-SD-OPT-01',
        source: 'foreign',
        category: 'FDS',
        make: 'NAFFCO',
        model: 'NFO-OP100',
        approvals: 'UL Listed, FM Approved',
        hsCode: '8531.10.00',
        origin: 'UAE',
        netWeightKg: '0.180',
        unit: 'Nos',
        descriptionHtml: '<b>Addressable Optical Smoke Detector</b>, Model: NFO-OP100, Brand: NAFFCO, UAE',
        descriptionText: 'Addressable Optical Smoke Detector, Model: NFO-OP100, Brand: NAFFCO, UAE',
        poPrice: '18.50',
        offerPrice: '32.00',
        installPrice: '450.00',
        pricingRule: 'standard',
        isActive: true,
      },
      {
        itemCode: 'NF-HD-ROR-01',
        source: 'foreign',
        category: 'FDS',
        make: 'NAFFCO',
        model: 'NFO-HT100',
        approvals: 'UL Listed, FM Approved',
        hsCode: '8531.10.00',
        origin: 'UAE',
        netWeightKg: '0.175',
        unit: 'Nos',
        descriptionHtml: '<b>Addressable Heat Detector</b>, Model: NFO-HT100, Brand: NAFFCO, UAE',
        descriptionText: 'Addressable Heat Detector, Model: NFO-HT100, Brand: NAFFCO, UAE',
        poPrice: '17.00',
        offerPrice: '30.00',
        installPrice: '450.00',
        pricingRule: 'standard',
        isActive: true,
      },
      {
        itemCode: 'NF-MM-01',
        source: 'foreign',
        category: 'FDS',
        make: 'NAFFCO',
        model: 'NFO-MM100',
        approvals: 'UL Listed',
        hsCode: '8541.29.00',
        origin: 'UAE',
        netWeightKg: '0.220',
        unit: 'Nos',
        descriptionHtml: '<b>Addressable Monitor Module</b>, Model: NFO-MM100, Brand: NAFFCO, UAE',
        descriptionText: 'Addressable Monitor Module, Model: NFO-MM100, Brand: NAFFCO, UAE',
        poPrice: '24.00',
        offerPrice: '42.00',
        installPrice: '550.00',
        pricingRule: 'standard',
        isActive: true,
      },
      {
        itemCode: 'NF-HS-01',
        source: 'foreign',
        category: 'FDS',
        make: 'NAFFCO',
        model: 'NFO-HS24',
        approvals: 'UL Listed, FM Approved',
        hsCode: '8512.30.00',
        origin: 'USA',
        netWeightKg: '0.350',
        unit: 'Nos',
        descriptionHtml: '<b>Horn Strobe (Wall Mount)</b>, Model: NFO-HS24, Brand: NAFFCO, USA',
        descriptionText: 'Horn Strobe (Wall Mount), Model: NFO-HS24, Brand: NAFFCO, USA',
        poPrice: '29.00',
        offerPrice: '48.00',
        installPrice: '600.00',
        pricingRule: 'standard',
        isActive: true,
      },
      {
        itemCode: 'NF-FACP-2L',
        source: 'foreign',
        category: 'FDS',
        make: 'NAFFCO',
        model: 'NFO-FACP-2L',
        approvals: 'UL Listed, FM Approved',
        hsCode: '8531.80.00',
        origin: 'UK',
        netWeightKg: '8.500',
        unit: 'Nos',
        descriptionHtml: '<b>Addressable Fire Alarm Control Panel (2-Loop)</b>, Model: NFO-FACP-2L, Brand: NAFFCO, UK',
        descriptionText: 'Addressable Fire Alarm Control Panel (2-Loop), Model: NFO-FACP-2L, Brand: NAFFCO, UK',
        poPrice: '1150.00',
        offerPrice: '1950.00',
        installPrice: '15000.00',
        pricingRule: 'standard',
        isActive: true,
      },
      {
        itemCode: 'NF-DLC-01',
        source: 'foreign',
        category: 'FDS',
        make: 'NAFFCO',
        model: 'NFO-DLC2',
        approvals: 'UL Listed',
        hsCode: '8531.80.00',
        origin: 'UK',
        netWeightKg: '0.420',
        unit: 'Nos',
        descriptionHtml: '<b>Dual Loop Card</b>, Model: NFO-DLC2, Brand: NAFFCO, UK',
        descriptionText: 'Dual Loop Card, Model: NFO-DLC2, Brand: NAFFCO, UK',
        poPrice: '310.00',
        offerPrice: '520.00',
        installPrice: '3500.00',
        pricingRule: 'standard',
        isActive: true,
      },
      {
        itemCode: 'NF-FD-UL120-SL',
        source: 'foreign',
        category: 'FD',
        make: 'NAFFCO',
        model: 'NFD-120-SL',
        approvals: 'UL-120',
        hsCode: '7308.30.00',
        origin: 'UAE',
        netWeightKg: '72.000',
        unit: 'Set',
        descriptionHtml: '<b>Fire Rated Steel Door (UL-120, 2-Hour, Single Leaf)</b>, Model: NFD-120-SL, Brand: NAFFCO, UAE',
        descriptionText: 'Fire Rated Steel Door (UL-120, 2-Hour, Single Leaf), Model: NFD-120-SL, Brand: NAFFCO, UAE',
        poPrice: '650.00',
        offerPrice: '1600.00',
        installPrice: '12000.00',
        pricingRule: 'half_list_fd',
        isActive: true,
      },
      {
        itemCode: 'NF-FC-SPEC-A',
        source: 'foreign',
        category: 'FC',
        make: 'NAFFCO',
        model: 'NFC-UL10D',
        approvals: 'UL 10D',
        hsCode: '6306.90.00',
        origin: 'UK',
        netWeightKg: '48.000',
        unit: 'Set',
        descriptionHtml: '<b>Automatic Fire Curtain (Spec A, UL 10D)</b>, Model: NFC-UL10D, Brand: NAFFCO, UK',
        descriptionText: 'Automatic Fire Curtain (Spec A, UL 10D), Model: NFC-UL10D, Brand: NAFFCO, UK',
        poPrice: '2100.00',
        offerPrice: '3450.00',
        installPrice: '25000.00',
        pricingRule: 'standard',
        isActive: true,
      },
    ])
    .onConflictDoNothing({ target: catalogItems.itemCode });

  // 5. Initial Admin User (Argon2id hashed)
  const adminEmail = env.SEED_ADMIN_EMAIL.toLowerCase().trim();
  const existingAdmin = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, adminEmail))
    .limit(1);

  if (existingAdmin.length === 0) {
    console.log(`[seed] Creating initial admin user (${adminEmail}) with Argon2id hash...`);
    const passwordHash = await argon2.hash(env.SEED_ADMIN_PASSWORD, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });
    await db.insert(users).values({
      name: env.SEED_ADMIN_NAME,
      email: adminEmail,
      passwordHash,
      role: 'admin',
      isActive: true,
      mustResetPassword: false,
    });
  } else {
    console.log(`[seed] Admin user ${adminEmail} already exists; skipping password overwrite.`);
  }

  console.log('[seed] Done.');
}

seed()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[seed] Failed:', err);
    await pool.end();
    process.exit(1);
  });
