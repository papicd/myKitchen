/**
 * Imports Serbian-translated TheMealDB recipes (recipes.sr.json) into MongoDB.
 *
 * - Ensures the "admin" user exists (owner of all imported recipes).
 * - Ensures every recipe type used by the data exists.
 * - Inserts each recipe once, keyed by source { provider: 'themealdb', externalId }.
 *
 * Usage (from apps/api):
 *   npm run import:themealdb -- --target=local
 *   npm run import:themealdb -- --target=atlas
 * Options:
 *   --dry-run   validate and report without writing anything
 *   --update    overwrite content of already imported recipes (ratings/comments are kept)
 * Env:
 *   IMPORT_ADMIN_PASSWORD  password for a newly created admin user (random one is generated otherwise)
 */
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as mongoose from 'mongoose';
import { Types } from 'mongoose';
import * as path from 'path';
import { RecipeTypeSchema } from '../../src/recipes/schemas/recipe-type.schema.js';
import { RecipeSchema } from '../../src/recipes/schemas/recipe.schema.js';
import { buildAccentInsensitivePattern } from '../../src/shared/search-normalization.js';
import { UserSchema } from '../../src/users/schemas/user.schema.js';

const PROVIDER = 'themealdb';
const API_ROOT = findPackageRoot(import.meta.dirname);
const DATA_FILE = path.join(API_ROOT, 'scripts/themealdb/recipes.sr.json');

// Works both from the .ts source and from the compiled output in dist/tools.
function findPackageRoot(startDir: string) {
  let dir = startDir;
  while (!fs.existsSync(path.join(dir, 'package.json'))) {
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`package.json not found above ${startDir}`);
    }
    dir = parent;
  }
  return dir;
}

const ADMIN_USER = {
  firstName: 'Admin',
  lastName: 'myKitchen',
  username: 'admin',
  email: 'admin@mykitchen.local',
};

const REQUIRED_TYPES: Array<{ name: string; color: string; description: string }> = [
  { name: 'dorucak', color: '#F59E0B', description: '' },
  { name: 'glavno jelo', color: '#EF4444', description: '' },
  { name: 'predjelo', color: '#8B5CF6', description: '' },
  { name: 'pasta', color: '#F97316', description: '' },
  { name: 'pizze', color: '#DC2626', description: '' },
  { name: 'slatka jela', color: '#EC4899', description: '' },
  { name: 'vegetarijanska hrana', color: '#10B981', description: '' },
  { name: 'veganska hrana', color: '#14B8A6', description: '' },
  { name: 'dodaci jelima', color: '#DB8A8E', description: 'Sosovi, prelivi, začini i drugi dodaci jelima.' },
  { name: 'prilozi', color: '#C421A6', description: 'Prilozi uz glavna jela.' },
  {
    name: 'Posna hrana',
    color: '#FFFF00',
    description: 'Jela bez mesa, mleka, mlečnih proizvoda i jaja (riba je dozvoljena).',
  },
  {
    name: 'riba i morski plodovi',
    color: '#0EA5E9',
    description: 'Jela od ribe, školjki, škampa i drugih morskih plodova.',
  },
  { name: 'supe i čorbe', color: '#B45309', description: 'Supe, čorbe, potaži i krem čorbe.' },
  { name: 'salate', color: '#84CC16', description: 'Salate kao predjelo, prilog ili samostalan obrok.' },
];

type ImportedRecipe = {
  externalId: string;
  title: string;
  shortDescription: string;
  description: string;
  ingredients: string[];
  steps: string[];
  preparationTime: string;
  servings: string;
  types: string[];
  image: string;
  youtube: string;
  sourceUrl: string;
};

function parseArgs(argv: string[]) {
  const args = new Map<string, string | true>();
  for (const arg of argv) {
    const match = arg.match(/^--([^=]+)(?:=(.*))?$/);
    if (match) args.set(match[1], match[2] ?? true);
  }
  const target = args.get('target');
  if (target !== 'local' && target !== 'atlas') {
    throw new Error('Pass --target=local or --target=atlas');
  }
  return { target, dryRun: args.has('dry-run'), update: args.has('update') } as const;
}

// Same precedence as the app's ConfigModule: process env, then .env.local, then .env.
function loadEnv() {
  const env: Record<string, string | undefined> = {};
  for (const file of ['.env', '.env.local']) {
    const fullPath = path.join(API_ROOT, file);
    if (!fs.existsSync(fullPath)) continue;
    for (const line of fs.readFileSync(fullPath, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (match) env[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { ...env, ...process.env };
}

function resolveUri(target: 'local' | 'atlas', env: Record<string, string | undefined>) {
  if (target === 'atlas') {
    const uri = env.MONGODB_ATLAS_URI?.trim();
    if (!uri) throw new Error('MONGODB_ATLAS_URI is not set');
    return uri;
  }
  return env.MONGODB_LOCAL_URI?.trim() || 'mongodb://127.0.0.1:27017/new-folder';
}

function loadData(): ImportedRecipe[] {
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as ImportedRecipe[];
  const ids = new Set<string>();
  for (const recipe of data) {
    const label = `${recipe.externalId} ${recipe.title}`;
    if (!recipe.externalId || ids.has(recipe.externalId)) {
      throw new Error(`Missing/duplicate externalId: ${label}`);
    }
    ids.add(recipe.externalId);
    if (!recipe.title?.trim() || !recipe.shortDescription?.trim()) {
      throw new Error(`Missing title/shortDescription: ${label}`);
    }
    if (!recipe.ingredients?.length || !recipe.steps?.length) {
      throw new Error(`Missing ingredients/steps: ${label}`);
    }
    if (!recipe.types?.length) throw new Error(`Missing types: ${label}`);
    if (!recipe.image) throw new Error(`Missing image: ${label}`);
  }
  return data;
}

async function main() {
  const { target, dryRun, update } = parseArgs(process.argv.slice(2));
  const data = loadData();
  const env = loadEnv();

  const connection = await mongoose
    .createConnection(resolveUri(target, env), { serverSelectionTimeoutMS: 15000 })
    .asPromise();
  console.log(
    `Connected to ${target} (db: ${connection.db?.databaseName})${dryRun ? ' [dry run]' : ''}`,
  );

  const Recipe = connection.model('Recipe', RecipeSchema);
  const RecipeType = connection.model('RecipeType', RecipeTypeSchema);
  const User = connection.model('User', UserSchema);

  try {
    if (!dryRun) await Recipe.createIndexes();

    // 1. Recipe types
    for (const name of new Set(data.flatMap((recipe) => recipe.types))) {
      if (!REQUIRED_TYPES.some((type) => type.name === name)) {
        throw new Error(`Recipe type "${name}" is not in REQUIRED_TYPES`);
      }
    }
    const typeIdsByName = new Map<string, Types.ObjectId>();
    for (const type of REQUIRED_TYPES) {
      let existing = await RecipeType.findOne({
        name: { $regex: `^${buildAccentInsensitivePattern(type.name)}$`, $options: 'i' },
      });
      if (!existing) {
        if (dryRun) {
          console.log(`  + would create recipe type "${type.name}"`);
          continue;
        }
        existing = await RecipeType.create(type);
        console.log(`  + created recipe type "${type.name}"`);
      }
      typeIdsByName.set(type.name, existing._id as Types.ObjectId);
    }

    // 2. Admin user
    let admin = await User.findOne({ username: ADMIN_USER.username });
    if (!admin) {
      if (await User.exists({ email: ADMIN_USER.email })) {
        throw new Error(`Email ${ADMIN_USER.email} is already used by another user`);
      }
      if (dryRun) {
        console.log(`  + would create user "${ADMIN_USER.username}"`);
      } else {
        const password = env.IMPORT_ADMIN_PASSWORD?.trim() || randomBytes(12).toString('base64url');
        admin = await User.create({
          ...ADMIN_USER,
          password: await bcrypt.hash(password, 10),
          isAdmin: true,
          isRecommended: false,
        });
        console.log(`  + created user "${ADMIN_USER.username}" (isAdmin: true)`);
        if (!env.IMPORT_ADMIN_PASSWORD) {
          console.log(`    generated password (shown only once, store it now): ${password}`);
        }
      }
    } else if (!admin.isAdmin) {
      throw new Error(`User "${ADMIN_USER.username}" exists but is not an admin; refusing to use it`);
    } else {
      console.log(`  = user "${ADMIN_USER.username}" already exists`);
    }

    // 3. Recipes
    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const recipe of data) {
      const typeIds = recipe.types
        .map((name) => typeIdsByName.get(name))
        .filter((id): id is Types.ObjectId => Boolean(id));
      if (!dryRun && typeIds.length !== recipe.types.length) {
        throw new Error(`Unresolved types for ${recipe.externalId}: ${recipe.types.join(', ')}`);
      }

      const mealUrl = `https://www.themealdb.com/meal/${recipe.externalId}`;
      const content = {
        title: recipe.title.trim(),
        shortDescription: recipe.shortDescription.trim(),
        description: recipe.description.trim(),
        ingredients: recipe.ingredients.map((item) => item.trim()).filter(Boolean),
        steps: recipe.steps.map((item) => item.trim()).filter(Boolean),
        preparationTime: recipe.preparationTime.trim(),
        servings: recipe.servings.trim(),
        typeIds,
        media: [
          { type: 'image' as const, url: recipe.image },
          ...(recipe.youtube ? [{ type: 'video' as const, url: recipe.youtube }] : []),
        ],
        links: [
          { label: 'TheMealDB', url: mealUrl },
          ...(recipe.sourceUrl ? [{ label: 'Originalni recept', url: recipe.sourceUrl }] : []),
        ],
      };

      const existing = await Recipe.findOne(
        { 'source.provider': PROVIDER, 'source.externalId': recipe.externalId },
        { _id: 1 },
      );

      if (existing) {
        if (update && !dryRun) {
          await Recipe.updateOne({ _id: existing._id }, { $set: content });
          updated++;
        } else {
          skipped++;
        }
        continue;
      }

      if (!dryRun && admin) {
        await Recipe.create({
          ...content,
          postedByRecommendedUser: Boolean(admin.isRecommended),
          createdBy: admin._id,
          source: { provider: PROVIDER, externalId: recipe.externalId, url: mealUrl },
        });
      }
      created++;
    }

    console.log(
      `Recipes: ${dryRun ? 'would create' : 'created'} ${created}, updated ${updated}, skipped ${skipped} (in file: ${data.length})`,
    );
    if (admin) {
      const owned = await Recipe.countDocuments({ createdBy: admin._id });
      console.log(`Recipes owned by "${ADMIN_USER.username}": ${owned}`);
    }
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
