const {chromium}=require('playwright');
const origin='https://jannatihramghar.com';
(async()=>{
 const browser=await chromium.launch();
 try {
 const page=await browser.newPage();
 page.setDefaultTimeout(8000);
 const traffic=[];
 await page.route('**/*',async route=>{
  const req=route.request(), u=new URL(req.url());
  if (/(^|\.)(googletagmanager\.com|google-analytics\.com|facebook\.com|facebook\.net)$/.test(u.hostname)){
   traffic.push(u);
   if(u.pathname.includes('/collect')||u.pathname==='/tr'||u.pathname==='/tr/') return route.fulfill({status:204});
  }
  if(req.method()!=='GET'&&req.method()!=='HEAD'&&!(u.origin===origin&&u.pathname==='/api/checkout/quote')) return route.abort();
  return route.continue();
 });
 let product;
 const check=async(name,fn)=>{try{if(!await fn()) throw Error('check failed');console.log('PASS '+name);}catch(e){console.log('FAIL '+name+' '+e.message.split('\n')[0]);}};
 const go=async(path)=>{const r=await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:18000});return r.status()===200;};
 await check('storefront and product pages',async()=>{
  if(!await go('/')||!await go('/shop'))return false;
  const link=page.locator('a[href^="/product/"]').first();
  product=await link.getAttribute('href');
  return await go(product)&&await page.getByRole('button',{name:'Add to Cart'}).isVisible();
 });
 await check('cart and quote',async()=>{
  if(!product||!await go(product))return false;
  const quote=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/checkout/quote'&&r.ok(),{timeout:10000}).catch(()=>null);
  await page.getByRole('button',{name:'Add to Cart'}).click();
  if(!await go('/cart'))return false;
  const response=await quote;
  return !!response&&Array.isArray((await response.json()).unitPrices)&&await go('/checkout');
 });
 await check('admin login page and dashboard authentication redirect',async()=>{
  if(!await go('/admin/login'))return false;
  await page.goto(origin+'/admin/dashboard',{waitUntil:'domcontentloaded',timeout:15000});
  return new URL(page.url()).pathname==='/admin/login';
 });
 await check('Web Push worker and manifest',async()=>{
  for(const path of ['/admin/push-sw.js','/admin/manifest.webmanifest']){
   const r=await page.request.get(origin+path,{timeout:12000});
   if(!r.ok()||r.headers()['content-type']?.includes('text/html'))return false;
  }
  return true;
 });
 traffic.length=0;
 await check('consent defaults and rejection',async()=>{
  await page.context().clearCookies();
  if(!await go('/'))return false;
  const reject=page.getByRole('button',{name:'Reject',exact:true});
  await reject.waitFor();
  await page.waitForTimeout(1200);
  if(traffic.length)return false;
  await reject.click();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForTimeout(1200);
  const pref=(await page.context().cookies()).find(c=>c.name==='jig_tracking_consent');
  return traffic.length===0&&pref?.value==='v1a0m0'&&pref.secure;
 });
 await page.context().clearCookies();
 traffic.length=0;
 if(await go('/')){
  await page.getByRole('button',{name:'Accept',exact:true}).click({timeout:8000}).catch(()=>{});
  await page.waitForTimeout(4500);
 }
 const ga=()=>traffic.some(u=>u.pathname.includes('/collect')&&u.searchParams.get('tid')==='G-SF4VKKHSBM'&&u.searchParams.get('en')==='page_view');
 const meta=()=>traffic.some(u=>u.searchParams.get('id')==='999562866105394'&&u.searchParams.get('ev')==='PageView');
 await check('GA4 production page_view request',ga);
 await check('Meta production PageView request',meta);
 traffic.length=0;
 await check('admin tracking exclusion after consent',async()=>{
  if(!await go('/admin/login'))return false;
  await page.waitForTimeout(1500);
  return traffic.length===0;
 });
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message.split('\n')[0]);process.exitCode=1;});
