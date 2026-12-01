const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const migrationName = '20261130000000_variants_and_promotions';
const recoveredCouponMigration = '20261112115850_add_coupon';
const expectedDatabase = 'commerce_migration_test';

function verifyTarget() {
  const expectedHost = process.argv[2]?.toLowerCase();
  assert.match(expectedHost ?? '', /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/,
    'Supply the direct hostname shown in Neon for commerce-migration-test.');
  const urls = ['DATABASE_URL', 'DIRECT_URL'].map((key) => {
    assert.ok(process.env[key], key + ' must already be set in this PowerShell session.');
    const url = new URL(process.env[key]);
    assert.ok(['postgresql:', 'postgres:'].includes(url.protocol), 'Expected a PostgreSQL connection.');
    assert.equal(decodeURIComponent(url.pathname.slice(1)), expectedDatabase, 'Unexpected database name.');
    assert.equal(url.hostname.replace(/-pooler(?=\.)/, ''), expectedHost, 'Endpoint does not match the supplied test-branch hostname.');
    return url;
  });
  assert.equal(urls[1].hostname, expectedHost, 'DIRECT_URL must use the test branch’s direct endpoint.');
  console.log('Verified configured test target: ' + expectedHost + '/' + expectedDatabase);
  return urls[1];
}

function prismaCli(args, env = process.env) {
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), ...args], {
    cwd: root, env, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Prisma command failed: ' + args.slice(0, 2).join(' '));
}

async function run() {
  const direct = verifyTarget();
  const projectSchema = path.join(root, 'prisma/schema.prisma');
  const checkEnv = { ...process.env, DATABASE_URL: direct.href, DIRECT_URL: direct.href };
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'jig-neon-commerce-'));
  const migrationRoot = path.join(root, 'prisma/migrations');
  const migrations = path.join(temporary, 'migrations');
  const stagedSchema = path.join(temporary, 'schema.prisma');
  const fixtureSchema = 'commerce_it_' + randomUUID().replaceAll('-', '');
  const { PrismaClient } = require(path.join(root, 'node_modules/@prisma/client'));
  const probe = new PrismaClient({ datasourceUrl: direct.href });
  try {
    const [row] = await probe.$queryRaw`SELECT current_database() AS database`;
    assert.equal(row.database, expectedDatabase);
  } finally {
    await probe.$disconnect();
  }
  if (!process.argv.includes('--fixture-only')) {
    prismaCli(['migrate', 'status', '--schema', projectSchema], checkEnv);
    prismaCli(['migrate', 'diff', '--from-schema-datasource', projectSchema, '--to-schema-datamodel', projectSchema, '--exit-code'], checkEnv);
    console.log('PASS target schema has all repository migrations and no Prisma schema drift');
  }

  const fixtureUrl = new URL(direct);
  fixtureUrl.searchParams.delete('options');
  fixtureUrl.searchParams.delete('pgbouncer');
  fixtureUrl.searchParams.set('schema', fixtureSchema);
  const fixtureEnv = { ...checkEnv, DATABASE_URL: fixtureUrl.href, DIRECT_URL: fixtureUrl.href };
  console.log('Synthetic fixtures will be written only to schema ' + fixtureSchema);
  fs.mkdirSync(migrations);
  fs.copyFileSync(projectSchema, stagedSchema);
  for (const item of fs.readdirSync(migrationRoot)) {
    if (item !== migrationName && item !== recoveredCouponMigration) {
      fs.cpSync(path.join(migrationRoot, item), path.join(migrations, item), { recursive: true });
    }
  }
  prismaCli(['migrate', 'deploy', '--schema', stagedSchema], fixtureEnv);
  prismaCli(['db', 'execute', '--schema', stagedSchema, '--file',
    path.join(root, 'ops/replay-coupon-on-empty-schema.sql')], fixtureEnv);
  fs.cpSync(path.join(migrationRoot, recoveredCouponMigration), path.join(migrations, recoveredCouponMigration), { recursive: true });
  prismaCli(['migrate', 'deploy', '--schema', stagedSchema], fixtureEnv);
  const baselineMigrations = fs.readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  await runFixtures(fixtureUrl.href, fixtureSchema, baselineMigrations, async () => {
    fs.cpSync(path.join(migrationRoot, migrationName), path.join(migrations, migrationName), { recursive: true });
    prismaCli(['migrate', 'deploy', '--schema', stagedSchema], fixtureEnv);
    prismaCli(['migrate', 'status', '--schema', stagedSchema], fixtureEnv);
    prismaCli(['migrate', 'diff', '--from-schema-datasource', stagedSchema, '--to-schema-datamodel', stagedSchema, '--exit-code'], fixtureEnv);
  });
  console.log('PASS completed all Neon commerce integration checks');
}

async function runFixtures(fixtureUrl, fixtureSchema, baselineMigrations, applyUpgrade) {
  require(path.join(root,'node_modules/ts-node')).register({transpileOnly:true, compilerOptions:{module:'CommonJS',moduleResolution:'Node'}});
  const Module=require('node:module');
  const resolve=Module._resolveFilename;
  Module._resolveFilename=function(name,...args){return resolve.call(this,name.startsWith('@/')?path.join(root,name.slice(2)):name,...args);};
  const from=(name)=>require(path.join(root,name));
  const { PrismaClient } = require(path.join(root, 'node_modules/@prisma/client'));
  const prisma = new PrismaClient({ datasourceUrl: fixtureUrl });
  // The route handlers share the explicitly scoped client for this test process.
  assert.equal(globalThis.prisma, undefined, 'An existing Prisma client was initialized before fixture setup.');
  globalThis.prisma = prisma;
  let legacySnapshot;
  const tables=['Category','Product','Variant','Coupon','Order','OrderItem','Review'];
  const fields=[
   '*','*','id,name,price,stock,"productId","sizeMl",images','*',
   'id,"orderNumber","customerName","customerPhone","deliveryAddress",city,subtotal,total,"couponId","couponCode",status',
   'id,"orderId","productId",variant,quantity,price','*',
  ];
  async function withFixtureSearchPath(work) {
    return prisma.$transaction(async (tx) => {
      const [database] = await tx.$queryRaw`SELECT current_database() AS name`;
      assert.equal(database.name, expectedDatabase, 'Runtime database mismatch.');
      // SET LOCAL semantics pin name resolution on the same connection as the raw SQL.
      await tx.$queryRaw`SELECT set_config('search_path', ${fixtureSchema}, true)`;
      const [identity] = await tx.$queryRaw`
        SELECT current_schema() AS schema, current_schemas(false) AS schemas
      `;
      assert.equal(identity.schema, fixtureSchema, 'Runtime schema mismatch.');
      assert.deepEqual(identity.schemas, [fixtureSchema], 'Unexpected search_path fallback.');
      return work(tx);
    }, { timeout: 60_000 });
  }
  async function snapshot(tx){
   const rows=await Promise.all(tables.map((table,i)=>tx.$queryRawUnsafe('SELECT '+fields[i]+' FROM "'+table+'" ORDER BY id')));
   return JSON.stringify(rows);
  }
  async function seed(tx){
   const applied = await tx.$queryRaw`
     SELECT migration_name FROM "_prisma_migrations"
     WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
     ORDER BY migration_name
   `;
   assert.deepEqual(applied.map((row) => row.migration_name), baselineMigrations,
     'Fixture schema must contain exactly the staged baseline migrations.');
   for(const sql of [
    `INSERT INTO "Category" (id,name,slug) VALUES ('fixture-cat','Fixture','fixture')`,
    `INSERT INTO "Product" (id,sku,name,description,price,stock,images,"categoryId","updatedAt") VALUES ('legacy-p','LEGACY','Legacy ihram','Legacy',1200,10,'[]','fixture-cat',now()),('cheap','CHEAP','Belt','Fixture',300,30,'[]','fixture-cat',now()),('race-p','RACE','Last unit','Fixture',700,1,'[]','fixture-cat',now())`,
    `INSERT INTO "Variant" (id,name,price,stock,"productId",images) VALUES ('legacy-v','Large',1250,0,'legacy-p','[]')`,
    `INSERT INTO "Coupon" (id,code,type,value) VALUES ('legacy-c','SAVE','FIXED',100)`,
    `INSERT INTO "Order" (id,"orderNumber","customerName","customerPhone","deliveryAddress",city,subtotal,total,"couponId","couponCode","updatedAt") VALUES ('legacy-o','FIX-OLD','Synthetic','03000000000','Synthetic','Lahore',1250,1350,'legacy-c','SAVE',now())`,
    `INSERT INTO "OrderItem" (id,"orderId","productId",variant,quantity,price) VALUES ('legacy-i','legacy-o','legacy-p','Large',1,1250)`,
    `INSERT INTO "Review" (id,"productId","orderItemId",rating,comment,status,"updatedAt") VALUES ('legacy-r','legacy-p','legacy-i',5,'Synthetic','Approved',now())`,
   ]) await tx.$executeRawUnsafe(sql);
   legacySnapshot=await snapshot(tx);
   console.log('Inserted and captured synthetic pre-upgrade product, variant, coupon, order, item and review.');
  }
  async function test(){
   await withFixtureSearchPath(async (tx) => {
     assert.equal(await snapshot(tx), legacySnapshot);
     await tx.$executeRaw`INSERT INTO "Variant" (id,name,"productId") VALUES ('old-writer','Old write','legacy-p')`;
   });
   const legacy=await prisma.variant.findUniqueOrThrow({where:{id:'legacy-v'}});
   assert.equal(legacy.active,true);assert.equal(legacy.independentStock,false);assert.equal(legacy.salePrice,null);
   assert.equal((await prisma.order.findUniqueOrThrow({where:{id:'legacy-o'}})).pricingBreakdown,null);
   assert.equal((await prisma.orderItem.findUniqueOrThrow({where:{id:'legacy-i'}})).variantId,null);
   console.log('PASS legacy rows match pre-upgrade snapshot, defaults correct, old-style INSERT succeeds');
   from('lib/auth.ts').isAdmin=async()=>true;
   const product=from('app/api/products/[id]/route.ts');
   const promotions=from('app/api/admin/promotions/route.ts');
   const quote=from('app/api/checkout/quote/route.ts').POST;
   const order=from('app/api/orders/route.ts').POST;
   const {saleCatalog}=from('lib/sale-catalog.ts');
   const request=(payload)=>new Request('http://127.0.0.1/fixture',{method:'POST',body:JSON.stringify(payload)});
   const response=async(fn,payload,status,args)=>{
    const r=await fn(request(payload),args);
    const body=await r.json();
    assert.equal(r.status,status,JSON.stringify(body));
    return body;
   };
   const line=(productId,quantity,variantId)=>({productId,quantity,variantId});
   const customer={customerName:'Synthetic',customerPhone:'03000000001',deliveryAddress:'Fixture',city:'Lahore'};
   const params={params:Promise.resolve({id:'legacy-p'})};
   const {product:updated}=await response(product.PATCH,{variants:[
    {id:'legacy-v',name:'Large',price:1250,stock:0,independentStock:false},
    {name:'Medium',price:1500,salePrice:1300,color:'White',size:'M',stock:5,images:['https://example.invalid/variant.png']},
   ]},200,params);
   const medium=updated.variants.find(v=>v.name==='Medium');
   assert.equal(updated.variants.find(v=>v.id==='old-writer').active,false);
   assert.equal(medium.stock,5);assert.equal(medium.color,'White');assert.equal(medium.size,'M');assert.equal(medium.name,'Medium');
   await response(product.PATCH,{variants:[
    {id:'legacy-v',name:'Large',price:1250,stock:0,independentStock:false},
    {...medium,price:1600,salePrice:1400,previousStock:5,stock:4,images:JSON.parse(medium.images)},
   ]},200,params);
   const edited=await prisma.variant.findUniqueOrThrow({where:{id:medium.id}});
   assert.equal(edited.stock,4);assert.equal(edited.salePrice,1400);assert.equal(edited.price,1600);assert.equal(edited.size,'M');
   const oldCart=await response(quote,{items:[{...line('legacy-p',1),variant:'Large'}]},200);
   assert.equal(oldCart.unitPrices[0],1250);
   console.log('PASS add/edit/archive variant, stable ID, legacy cart and shared inventory');
   const create=(kind,details)=>response(promotions.POST,{kind,name:'Fixture '+kind,active:true,type:'PERCENT',value:10,productIds:[],categoryIds:[],settings:{},...details},201);
   const qty=(await create('QUANTITY',{type:'FREE',productIds:['legacy-p','cheap'],settings:{minimum:2,reward:1,maxApplications:1,mixVariants:true}})).promotion;
   const items=[line('legacy-p',2,medium.id),line('cheap',1)];
   const initial=await response(quote,{items:[line('legacy-p',1,medium.id),line('cheap',1)]},200);
   assert.equal(initial.progress[0].additional,1);
   const free=await response(quote,{items,cod:true},200);
   assert.equal(free.originalSubtotal,3500);assert.equal(free.saleDiscount,400);
   assert.equal(free.quantityDiscount,300);assert.equal(free.total,3070);
   await response(quote,{items,couponCode:'SAVE'},400);
   await prisma.promotion.update({where:{id:qty.id},data:{allowCoupons:true}});
   const combined=await response(quote,{items,couponCode:'SAVE',cod:true},200);
   assert.equal(combined.total,2970);
   const sale=(await create('SALE',{value:20,productIds:['legacy-p'],startsAt:'2020-01-01T12:00',endsAt:'2099-01-01T12:00',settings:{homepage:true,order:1,overrides:{'legacy-p':{type:'FIXED',value:500}}}})).promotion;
   assert.equal(sale.startsAt,'2020-01-01T07:00:00.000Z');
   const saleQuote=await response(quote,{items,cod:true},200);
   assert.equal(saleQuote.unitPrices[0],1100);assert.equal(saleQuote.quantityDiscount,0);
   assert.equal((await saleCatalog()).some(x=>x.offer.id===sale.id),true);
   await prisma.promotion.update({where:{id:sale.id},data:{endsAt:new Date(1)}});
   assert.equal((await saleCatalog()).some(x=>x.offer.id===sale.id),false);
   const placed=await response(order,{...customer,items,couponCode:'SAVE',expectedTotal:combined.total},201);
   const stored=await prisma.order.findUniqueOrThrow({where:{orderNumber:placed.orderNumber},include:{items:true}});
   assert.equal(stored.total,2970);assert.equal(stored.pricingBreakdown.savings,800);
   assert.equal(stored.items.find(i=>i.productId==='legacy-p').variantId,medium.id);
   assert.equal((await prisma.variant.findUniqueOrThrow({where:{id:medium.id}})).stock,2);
   assert.equal((await prisma.coupon.findUniqueOrThrow({where:{code:'SAVE'}})).usedCount,1);
   console.log('PASS quantity offer, coupon stacking, cheapest free reward, sale override, availability/expiration, stored checkout breakdown');
   const racers=Array.from({length:8},()=>order(request({...customer,items:[line('race-p',1)]})));
   const statuses=(await Promise.all(racers)).map(r=>r.status);
   assert.equal(statuses.filter(x=>x===201).length,1);
   assert.ok(statuses.every(x=>[201,400,409].includes(x)));
   assert.equal((await prisma.product.findUniqueOrThrow({where:{id:'race-p'}})).stock,0);
   assert.equal(await prisma.orderItem.count({where:{productId:'race-p'}}),1);
   console.log('PASS eight concurrent last-unit orders, statuses '+JSON.stringify(statuses)+', final stock 0 and one order item');
  }
  async function extra(){
   const quote=from('app/api/checkout/quote/route.ts').POST;
   const order=from('app/api/orders/route.ts').POST;
   const req=(b)=>new Request('http://127.0.0.1/fixture',{method:'POST',body:JSON.stringify(b)});
   const categoryId='fixture-cat';
   const p=await prisma.product.create({data:{sku:'RACE-V',name:'Variant race',description:'Fixture',categoryId,price:1000,images:'[]',variants:{create:{name:'Last',price:1000,stock:1,independentStock:true}}},include:{variants:true}});
   const variantId=p.variants[0].id;
   const other=await prisma.product.create({data:{sku:'EXTRA-Q',name:'Quantity tests',description:'Fixture',categoryId,price:1000,stock:30,images:'[]'}});
   for(const [type,value,quantity,expected] of [['PERCENT',10,2,200],['FIXED',175,2,175],['GET_PERCENT',50,3,500],['FREE',100,3,1000]]){
    const promo=await prisma.promotion.create({data:{kind:'QUANTITY',name:type,type,value,active:true,productIds:[other.id],settings:{minimum:2,reward:1,maxApplications:1,mixVariants:true}}});
    const q=await quote(req({items:[{productId:other.id,quantity}]})); assert.equal(q.status,200);
    assert.equal((await q.json()).quantityDiscount,expected);
    await prisma.promotion.update({where:{id:promo.id},data:{active:false}});
   }
   const customer={customerName:'Synthetic',customerPhone:'03000000001',deliveryAddress:'Fixture',city:'Lahore'};
   const racers=Array.from({length:8},()=>order(req({...customer,items:[{productId:p.id,variantId,quantity:1}]})));
   const statuses=(await Promise.all(racers)).map(r=>r.status);
   assert.equal(statuses.filter(x=>x===201).length,1);
   assert.ok(statuses.every(x=>[201,400,409].includes(x)));
   assert.equal((await prisma.variant.findUniqueOrThrow({where:{id:variantId}})).stock,0);
   assert.equal(await prisma.orderItem.count({where:{variantId}}),1);
   console.log('PASS all four quantity discount types and eight concurrent independent-variant orders '+JSON.stringify(statuses));
  }

  try {
    assert.equal(from('lib/prisma.ts').prisma, prisma, 'Routes must use the isolated Prisma client.');
    await withFixtureSearchPath(seed);
    await applyUpgrade();
    await test();
    await extra();
  } finally {
    delete globalThis.prisma;
    await prisma.$disconnect();
  }
}

run().catch((error) => {
  console.error('FAIL', error.message);
  process.exitCode = 1;
});
