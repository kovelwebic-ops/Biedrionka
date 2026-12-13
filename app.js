"use strict";

/* ============ дані ============ */
const DEPTS = ["P01","P02","P03","P21"];
const BASE_RATES = {
  P01:{norm:[195,224.25,253.50], b:[0.1897,0.2026,0.2128], n:[0.1436,0.1513,0.1615]},
  P02:{norm:[250,287.50,325.00], b:[0.1480,0.1580,0.1660], n:[0.1120,0.1180,0.1260]},
  P03:{norm:[315,362.25,409.50], b:[0.1175,0.1254,0.1317], n:[0.0889,0.0937,0.1000]},
  P21:{norm:[180,207.00,234.00], b:[0.2056,0.2194,0.2306], n:[0.1556,0.1639,0.1750]}
};
const TIERS = [100,115,130];
const BLEND_QTY = 3000;
/* Доплата за кожну годину роботи (без блокування). Однакова в netto і brutto,
   рахується лише в «До виплати» за місяць. */
const HOUR_BONUS = 2.5;
const KEY = "akkord.v2";

const DEF = () => ({
  v:3,
  settings:{rate:"n", lastDept:"P01", theme:"dark"},
  rates:JSON.parse(JSON.stringify(BASE_RATES)),
  shifts:[], blends:[], penalties:[], expenses:[], reports:[], plan:null
});

let S = load();
let ui = {tab:"shift", openDay:null, month:null, sheet:null, pad:"", ctx:null, snap:null};

function load(){
  try{
    const raw = localStorage.getItem(KEY) || localStorage.getItem("akkord.v1");
    return raw ? normalize(JSON.parse(raw)) : DEF();
  }catch(e){ return DEF(); }
}
/* Оголошені через function, а не const: normalize() працює вже на рядку з
   `let S = load()`, тобто раніше за все, що нижче. */
function isNum(v){ return typeof v === "number" && isFinite(v); }
function okTiers(t){
  return !!t && typeof t === "object" && !Array.isArray(t)
    && Object.values(t).every(v => v===0 || v===1 || v===2);
}
function okPos(p){ return Number.isInteger(p) && p>0; }
/* План прикидки ЗП необовʼязковий: зіпсовані дні відкидаємо по одному,
   зіпсований шаблон чи ставку — повертаємо до автоматичних. */
function okSpan(x){ return !!x && /^\d{2}:\d{2}$/.test(x.from) && /^\d{2}:\d{2}$/.test(x.to); }
function normPlan(p){
  if(!p || typeof p !== "object" || Array.isArray(p)) return null;
  const days = {};
  if(p.days && typeof p.days === "object" && !Array.isArray(p.days))
    for(const [k,v] of Object.entries(p.days))
      if(/^\d{4}-\d{2}-\d{2}$/.test(k) && (v===null || okSpan(v))) days[k] = v===null ? null : {from:v.from, to:v.to};
  return {days, tpl: okSpan(p.tpl) ? {from:p.tpl.from, to:p.tpl.to} : null,
          rate: isNum(p.rate) && p.rate>0 ? p.rate : null};
}
function triple(a){ return Array.isArray(a) && a.length===3 && a.every(v=>isNum(v) && v>0); }
/* Відділ не звіряємо зі списком: у старих даних можуть бути закриті відділи,
   і краще показати їх за типовою ставкою, ніж викинути цілу зміну. */
function okShift(s){
  return !!s && typeof s.date === "string" && isNum(s.start) && (s.end==null || isNum(s.end))
    && Array.isArray(s.blocks) && Array.isArray(s.legs) && s.legs.length > 0
    && s.legs.every(l => !!l && typeof l.dept === "string" && isNum(l.start)
        && Array.isArray(l.cartons) && l.cartons.every(c => !!c && isNum(c.qty)));
}
function okReport(r){
  return !!r && /^\d{4}-\d{2}$/.test(r.ym) && /^\d{4}-\d{2}-\d{2}$/.test(r.through)
    && r.through.slice(0,7)===r.ym
    && !!r.depts && typeof r.depts === "object" && !Array.isArray(r.depts)
    && Object.values(r.depts).every(d => !!d && isNum(d.qty) && isNum(d.h) && d.qty>=0 && d.h>=0);
}

/* Єдині ворота для чужих даних — і з localStorage, і з відновленої копії.
   Перевіряти треба саме те, на що спирається решта коду: ставка без norm
   не завалить load() (у нього є catch), вона завалить рендер — уже поза
   будь-яким catch. Тоді застосунок білий екран і після перезапуску теж. */
function normalize(d){
  const base = DEF();
  base.settings = Object.assign(base.settings, d.settings||{});
  if(!["n","b"].includes(base.settings.rate)) base.settings.rate = "n";
  if(!["dark","light"].includes(base.settings.theme)) base.settings.theme = "dark";
  if(!DEPTS.includes(base.settings.lastDept)) base.settings.lastDept = DEPTS[0];
  for(const dep of DEPTS){
    const r = d.rates && d.rates[dep];
    if(r && triple(r.norm) && triple(r.b) && triple(r.n))
      base.rates[dep] = {norm:[...r.norm], b:[...r.b], n:[...r.n]};
  }
  const arr = k => Array.isArray(d[k]) ? d[k] : [];
  /* Старі зміни планок не мають — це нормально, у них просто не буде суми.
     Зіпсовані планки прибираємо, щоб не показати NaN замість грошей. */
  base.shifts = arr("shifts").filter(okShift).map(s => {
    let r = s;
    if(r.tiers!==undefined && !okTiers(r.tiers)){ const {tiers, ...rest} = r; r = rest; }
    /* Позиції в замовленні необовʼязкові. Зіпсовані прибираємо, а саме
       замовлення лишаємо як є. Зміни без позицій не чіпаємо взагалі. */
    if(r.legs.some(l => l.cartons.some(c => c.pos!==undefined && !okPos(c.pos))))
      r = {...r, legs: r.legs.map(l => ({...l, cartons: l.cartons.map(c => {
        if(c.pos===undefined || okPos(c.pos)) return c;
        const {pos, ...rest} = c; return rest;
      })}))};
    return r;
  });
  /* id потрібен, щоб рядок можна було видалити; без нього він застрягне назавжди */
  base.blends = arr("blends").filter(b => b && typeof b.date === "string")
    .map(b => ({...b, id: b.id || uid()}));
  /* Штрафи й витрати однакові за будовою: дата, сума, примітка. */
  const amounts = k => arr(k).filter(p => p && typeof p.date === "string" && isNum(p.amount))
    .map(p => ({...p, id: p.id || uid()}));
  base.penalties = amounts("penalties");
  base.expenses = amounts("expenses");
  /* До v3 дата видайності у формі була «по (включно)». А звіти пишуть «до 18»
     у значенні «по 17-те», і люди вписували число зі звіту — тож день видайності
     випадав з підрахунку. Тепер у формі «до (не включно)», а в даних, як і
     раніше, останній охоплений день. Старі записи посеред місяця зсуваємо на
     день назад, до того, що мали на увазі. Звіт за весь місяць (по останнє
     число) лишається як є. Один раз: збережене вже має v:3. */
  const legacy = !(d.v >= 3);
  base.reports = arr("reports").filter(okReport).map(r =>
    legacy && r.through !== lastDay(r.ym) && r.through.slice(8) !== "01"
      ? {...r, through: addDays(r.through, -1)} : r);
  base.plan = normPlan(d.plan);
  return base;
}
function save(){ try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){} }

/* ============ утиліти ============ */
function uid(){ return Math.random().toString(36).slice(2,9)+Date.now().toString(36).slice(-4); }
function now(){ return Date.now(); }
function pad2(n){ return String(n).padStart(2,"0"); }
function dkey(ts){ const d=new Date(ts); return d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate()); }
function ymOf(d){ return d.getFullYear()+"-"+pad2(d.getMonth()+1); }
function hhmm(ts){ const d=new Date(ts); return pad2(d.getHours())+":"+pad2(d.getMinutes()); }
function dur(ms){ if(!(ms>0)) ms=0; const m=Math.round(ms/60000); return Math.floor(m/60)+":"+pad2(m%60); }
const MONTHS=["Січень","Лютий","Березень","Квітень","Травень","Червень","Липень","Серпень","Вересень","Жовтень","Листопад","Грудень"];
const WD=["Нд","Пн","Вт","Ср","Чт","Пт","Сб"];
const group = s => String(s).replace(/\B(?=(\d{3})+(?!\d))/g," ");
/* Картони без розділювача тисяч на будь-якій довжині: пробіл у "53 294"
   читається як два числа поспіль. Групує лише money(). */
const nf = n => String(Math.round(n));
function money(v){
  const s = Math.abs(v).toFixed(2).split(".");
  return (v<0?"−":"")+group(s[0])+","+s[1]+" zł";
}
const dec = (n,d) => Number(n).toFixed(d).replace(".",",");
const normFmt = v => Number.isInteger(v) ? String(v) : dec(v,2);
function plural(n, one, few, many){
  const a = Math.abs(n)%100, b = a%10;
  return (a>10 && a<20) ? many : b===1 ? one : (b>=2 && b<=4) ? few : many;
}
const nShifts = n => n+" "+plural(n,"зміну","зміни","змін");
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const dLabel = ds => ds.slice(8,10)+"."+ds.slice(5,7);
function lastDay(ym){
  const [y,m] = ym.split("-").map(Number);
  return ym+"-"+pad2(new Date(y,m,0).getDate());
}
/* Опівдні, щоб перехід на літній/зимовий час не зсунув дату. */
function addDays(ds, n){
  const d = new Date(ds+"T12:00:00"); d.setDate(d.getDate()+n); return dkey(d.getTime());
}
/* Які дні покриває видайність: «01–17.12», або «01.12», якщо лише перший. */
const repSpan = through => through.slice(8)==="01" ? dLabel(through) : "01–"+dLabel(through);
/* Числа з видайності: кома або крапка, пробіли не заважають. Порожнє — NaN. */
function parseNum(s){
  const t = String(s).replace(/\s/g,"").replace(",",".");
  return t ? Number(t) : NaN;
}
/* Час приймаємо і як у видайності (78,28), і як у застосунку (78:17). */
function parseHours(s){
  const m = /^\s*(\d+):([0-5]?\d)\s*$/.exec(s);
  return m ? +m[1] + m[2]/60 : parseNum(s);
}

function toast(msg){
  const old = document.querySelector(".toast"); if(old) old.remove();
  const el = document.createElement("div"); el.className="toast"; el.textContent=msg;
  document.body.appendChild(el);
  setTimeout(()=>el.remove(), 1800);
}

/* ============ розрахунки ============ */
function rateOf(dept){ const r = S.rates[dept] || BASE_RATES.P01; return r[S.settings.rate]; }
function normOf(dept){ const r = S.rates[dept] || BASE_RATES.P01; return r.norm[0]; }
function tierIndex(pct){ return pct>=130 ? 2 : pct>=115 ? 1 : 0; }
/* Норма виконана — один зелений незалежно від планки, ні — сірий. */
function tone(p){ return p<100 ? "var(--dim)" : "var(--norm)"; }
function pctNum(pct){ return pct>=1000 ? "999+" : Math.round(pct); }

const activeShift = () => S.shifts.find(s => !s.end) || null;

function blockedIn(sh, from, to, t){
  let ms = 0;
  for(const b of sh.blocks){
    const be = b.end==null ? t : b.end;
    ms += Math.max(0, Math.min(be,to) - Math.max(b.start,from));
  }
  return ms;
}

/* Зміна — тільки факти: картони, час, норма. Жодних грошей: ставка відома за місяць. */
function calc(sh){
  const t = now();
  const end = sh.end || t;
  const map = new Map();
  for(const leg of sh.legs){
    const le = leg.end || end;
    const bl = blockedIn(sh, leg.start, le, t);
    const net = Math.max(0, Math.max(0, le-leg.start) - bl);
    let r = map.get(leg.dept);
    if(!r){ r = {dept:leg.dept, qty:0, workMs:0, blockMs:0}; map.set(leg.dept, r); }
    r.qty += leg.cartons.reduce((a,c)=>a+c.qty,0);
    r.workMs += net;
    r.blockMs += bl;
  }
  const rows = [...map.values()];
  let qty=0, workMs=0, blockMs=0;
  for(const r of rows){
    r.norm = (r.workMs/3600000) * normOf(r.dept);
    r.pct = r.norm>0 ? r.qty/r.norm*100 : 0;
    qty+=r.qty; workMs+=r.workMs; blockMs+=r.blockMs;
  }
  return {qty, rows, workMs, blockMs};
}

/* Видайність — істина за свій період: суми по відділах від 1 числа до through
   включно. Зміни цього періоду місяць не рахує, а ті, що пізніше, йдуть поверх.
   Самі зміни не змінюються, тож без видайності все повертається як було. */
const reportOf = ym => S.reports.find(r => r.ym===ym) || null;
const coveredBy = (rep, s) => !!rep && s.date <= rep.through;

/* Місяць — єдине місце, де рахуються гроші.
   У кожного відділу свій відсоток, свій поріг і своя ставка. */
function monthCalc(ym){
  const list = S.shifts.filter(s=>s.end && s.date.slice(0,7)===ym);
  const rep = reportOf(ym);
  const map = new Map();
  const add = (dept, q, nrm, ms) => {
    let b = map.get(dept);
    if(!b){ b = {dept, qty:0, norm:0, workMs:0}; map.set(dept, b); }
    b.qty+=q; b.norm+=nrm; b.workMs+=ms;
  };
  let qty=0, workMs=0, blockMs=0;
  if(rep) for(const [dept,d] of Object.entries(rep.depts)){
    const ms = d.h*3600000;
    add(dept, d.qty, d.h*normOf(dept), ms);
    qty+=d.qty; workMs+=ms;
  }
  for(const s of list){
    const c = calc(s);
    /* Блокування у видайності немає, тож воно завжди береться зі змін. */
    blockMs+=c.blockMs;
    if(coveredBy(rep, s)) continue;
    qty+=c.qty; workMs+=c.workMs;
    for(const r of c.rows) add(r.dept, r.qty, r.norm, r.workMs);
  }
  const rows = [...map.values()].sort((a,b)=>a.dept.localeCompare(b.dept));
  let pay = 0;
  for(const r of rows){
    /* Поріг за відсотком відділу, далі просто картони × ставка цього порогу.
       Усе до 115% рахується за ставкою 100%. */
    r.pct = r.norm>0 ? r.qty/r.norm*100 : 0;
    r.ti = tierIndex(r.pct);
    r.rate = rateOf(r.dept)[r.ti];
    r.pay = r.qty * r.rate;
    r.tempo = r.workMs>0 ? r.qty/(r.workMs/3600000) : 0;
    /* Реальна ставка за годину: скільки вийшло на ділі, а не за таблицею норм.
       Години ті самі, що в «Час» картки, — без блокування. */
    r.hourly = r.workMs>0 ? r.pay/(r.workMs/3600000) : 0;
    r.formula = "ставка "+TIERS[r.ti]+"% · "+nf(r.qty)+" × "+dec(r.rate,4);
    pay += r.pay;
  }
  const ofMonth = list => list.filter(p=>p.date.slice(0,7)===ym).sort((a,b)=>a.date.localeCompare(b.date));
  const pen = ofMonth(S.penalties), exp = ofMonth(S.expenses);
  const penSum = pen.reduce((a,p)=>a+p.amount,0), expSum = exp.reduce((a,p)=>a+p.amount,0);
  const bonus = (workMs/3600000) * HOUR_BONUS;
  return {rows, qty, pay, bonus, pen, penSum, exp, expSum, total: pay+bonus-penSum-expSum, workMs, blockMs};
}

/* Планка кожного відділу зміни — та, що зараз стоїть у статистиці місяця
   (там лише завершені зміни). Власні час і норма зміни ролі не грають. */
function monthTiers(ym){
  const t = {};
  for(const r of monthCalc(ym).rows) t[r.dept] = r.ti;
  return t;
}
function shiftTiers(sh){
  const all = monthTiers(sh.date.slice(0,7));
  const t = {};
  for(const leg of sh.legs) t[leg.dept] = all[leg.dept] || 0;
  return t;
}
/* Зароблено за зміну: картони відділу × ставка його планки. */
function shiftPay(c, tiers){
  return c.rows.reduce((a,r) => a + r.qty * rateOf(r.dept)[tiers[r.dept] || 0], 0);
}

/* ============ рекорди ============ */
/* За весь час, лише завершені зміни. Видайність дає суми за місяць, а не по
   змінах, тому на рекорди не впливає. Гроші — ті самі, що в історії зміни
   (зафіксована планка); у старих змін її немає, тож для них планка їхнього місяця.
   Рівний результат не перебиває рекорд: дата лишається за тим, хто поставив першим. */
function records(){
  const beats = (cur, v, date) => v>0 && (!cur || v>cur.v || (v===cur.v && date<cur.date));
  const orders = {}, oldTiers = new Map();
  let qty = null, pay = null;
  for(const s of S.shifts){
    if(!s.end) continue;
    for(const leg of s.legs) for(const o of leg.cartons)
      if(beats(orders[leg.dept], o.qty, s.date)) orders[leg.dept] = {v:o.qty, date:s.date, id:o.id, pos:o.pos};
    const c = calc(s);
    if(beats(qty, c.qty, s.date)) qty = {v:c.qty, date:s.date};
    let t = s.tiers;
    if(!t){
      const ym = s.date.slice(0,7);
      if(!oldTiers.has(ym)) oldTiers.set(ym, monthTiers(ym));
      t = oldTiers.get(ym);
    }
    const p = shiftPay(c, t);
    if(beats(pay, p, s.date)) pay = {v:p, date:s.date};
  }
  return {orders, qty, pay};
}

/* ============ графік норми ============ */
/* Відсоток кожного відділу, накопичений з 1 числа до кінця кожного дня зі
   зміною, — саме він вирішує планку, і остання точка збігається з карткою
   відділу. Видайність дає лише суму за період, тож до її дати лінія йде за
   змінами, а від неї — за звітом. Менше пів години на відділі — ще не норма,
   а випадкове число, тому такого на графіку немає. */
function normSeries(ym){
  const rep = reportOf(ym), byDay = {};
  for(const s of S.shifts) if(s.end && s.date.slice(0,7)===ym) (byDay[s.date] = byDay[s.date]||[]).push(s);
  if(rep && !byDay[rep.through]) byDay[rep.through] = [];
  const days = Object.keys(byDay).sort(), vals = {};
  let acc = {};
  const add = (dept, qty, norm, ms) => {
    const a = acc[dept] || (acc[dept] = {qty:0, norm:0, ms:0});
    a.qty += qty; a.norm += norm; a.ms += ms;
  };
  days.forEach((ds,i) => {
    if(rep && ds===rep.through){
      acc = {};
      for(const [dept,d] of Object.entries(rep.depts)) add(dept, d.qty, d.h*normOf(dept), d.h*3600000);
    } else for(const s of byDay[ds]) for(const r of calc(s).rows) add(r.dept, r.qty, r.norm, r.workMs);
    for(const dept in acc) if(acc[dept].ms>=1800000)
      (vals[dept] = vals[dept] || Array(days.length).fill(null))[i] = acc[dept].qty/acc[dept].norm*100;
  });
  return {days: days.map(ds => +ds.slice(8)), ym,
    lines: Object.keys(vals).sort().filter(d => vals[d][days.length-1]!=null).map(dept => ({dept, v:vals[dept]}))};
}
/* Плавна крива, що проходить рівно через точки й не вигинається за них. */
function smoothPath(p){
  const n = p.length;
  if(n<2) return "";
  const s = [], m = [];
  for(let i=0;i<n-1;i++) s.push((p[i+1][1]-p[i][1])/(p[i+1][0]-p[i][0]));
  for(let i=0;i<n;i++) m.push(i===0 ? s[0] : i===n-1 ? s[n-2] : s[i-1]*s[i]<=0 ? 0 : 2*s[i-1]*s[i]/(s[i-1]+s[i]));
  const f = v => v.toFixed(2);
  let d = "M"+f(p[0][0])+" "+f(p[0][1]);
  for(let i=0;i<n-1;i++){
    const h = (p[i+1][0]-p[i][0])/3;
    d += "C"+f(p[i][0]+h)+" "+f(p[i][1]+m[i]*h)+" "+f(p[i+1][0]-h)+" "+f(p[i+1][1]-m[i+1]*h)+" "+f(p[i+1][0])+" "+f(p[i+1][1]);
  }
  return d;
}
const lineColor = dept => DEPTS.includes(dept) ? "var(--c"+dept+")" : "var(--dim)";
/* Те, що намальовано зараз: за ним дотик знаходить день. */
let chart = null;
function normChart(ym){
  const s = normSeries(ym);
  chart = null;
  if(s.days.length<2 || !s.lines.length) return "";
  const all = s.lines.flatMap(l => l.v).filter(v => v!=null), clamp = (v,a,b) => Math.max(a, Math.min(b, v));
  /* Пороги видно завжди, а дике число першого дня не сплющує решту: воно
     впирається в край, справжнє — у підписі. */
  const lo = clamp(Math.floor((Math.min(...all)-5)/10)*10, 50, 90), hi = clamp(Math.ceil((Math.max(...all)+5)/10)*10, 140, 180);
  const last = Math.max(7, s.days[s.days.length-1]);
  const X = d => (d-1)/(last-1)*100, Y = v => (hi-clamp(v,lo,hi))/(hi-lo)*100;
  chart = {...s, X, Y};
  const paths = s.lines.map(l => {
    const runs = [[]];
    l.v.forEach((v,i) => v==null ? runs.push([]) : runs[runs.length-1].push([X(s.days[i]), Y(v)]));
    return `<path d="${runs.map(smoothPath).join("")}" style="stroke:${lineColor(l.dept)}"/>`;
  }).join("");
  const ticks = [1,5,10,15,20,25,30].filter(d => d<=last);
  return `<div class="sect">
    <div class="sect-head"><span>Норма за місяць</span><i class="num nc-date" id="ncDate"></i></div>
    <div class="nc" id="nc">
      ${TIERS.map(t => `<i class="nc-y" style="top:${Y(t).toFixed(2)}%"><b>${t}</b></i>`).join("")}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>
      <i class="nc-x" id="ncLine"></i>
      ${s.lines.map(l => `<i class="nc-dot" style="background:${lineColor(l.dept)}"></i>`).join("")}
      ${ticks.map(d => `<i class="nc-d" style="left:${X(d).toFixed(2)}%">${d}</i>`).join("")}
    </div>
    <div class="nc-leg">${s.lines.map(l => `<div><i style="background:${lineColor(l.dept)}"></i><span>${esc(l.dept)}</span><b class="num"></b></div>`).join("")}</div>
  </div>`;
}
/* Ставить точки й підписи на день i; без i — на останній. */
function paintChart(i){
  const c = chart, box = document.getElementById("nc"); if(!c || !box) return;
  const end = c.days.length-1, k = i==null ? end : i, x = c.X(c.days[k]).toFixed(2)+"%";
  document.getElementById("ncDate").textContent = dLabel(c.ym+"-"+pad2(c.days[k]));
  const line = document.getElementById("ncLine"); line.style.left = x; line.hidden = k===end;
  const dots = box.querySelectorAll(".nc-dot"), vals = document.querySelectorAll(".nc-leg b");
  c.lines.forEach((l,n) => {
    const v = l.v[k], dot = dots[n];
    dot.hidden = v==null;
    if(v!=null){ dot.style.left = x; dot.style.top = c.Y(v).toFixed(2)+"%"; }
    vals[n].textContent = v==null ? "—" : pctNum(v)+"%";
  });
}
function chartAt(ev){
  const box = ev.target.closest && ev.target.closest("#nc"); if(!box || !chart) return false;
  const r = box.getBoundingClientRect(), x = (ev.clientX-r.left)/r.width*100;
  let best = 0;
  chart.days.forEach((d,i) => { if(Math.abs(chart.X(d)-x) < Math.abs(chart.X(chart.days[best])-x)) best = i; });
  paintChart(best);
  return true;
}
/* Мишею — наведення, пальцем — дотик або рух убік. Прокрутка сторінки
   (pointercancel) вибір скидає. */
document.addEventListener("pointermove", ev => { if(!chartAt(ev) && ev.pointerType==="mouse" && chart) paintChart(); });
document.addEventListener("pointercancel", () => { if(chart) paintChart(); });
document.addEventListener("click", chartAt);

/* ============ календар і прикидка ЗП ============ */
/* Зелений день — є завершена зміна. Сьогоднішня, що ще триває, зеленою не
   стає: у розрахунку її ще немає, тож у прикидці її можна поставити в план.
   З plan — це календар вікна прикидки: майбутні дні натискаються. */
function calGrid(ym, plan, sel){
  const [y,m] = ym.split("-").map(Number), days = new Date(y,m,0).getDate();
  const lead = (new Date(y,m-1,1).getDay()+6)%7, today = dkey(now());
  const done = new Set(S.shifts.filter(s => s.end && s.date.slice(0,7)===ym).map(s => s.date));
  let h = "";
  for(let i=0;i<lead;i++) h += "<span></span>";
  for(let d=1; d<=days; d++){
    const ds = ym+"-"+pad2(d), c = ["cd"];
    if(done.has(ds)) c.push("w"); else if(plan && d in plan) c.push("p");
    if(ds===today) c.push("t");
    if(sel===d) c.push("sel");
    if(ds<today && !done.has(ds)) c.push("past");
    if((lead+d-1)%7===6) c.push("sun");
    h += plan && !done.has(ds) && ds>=today
      ? `<button class="${c.join(" ")}" data-act="pday" data-v="${d}">${d}</button>`
      : `<span class="${c.join(" ")}">${d}</span>`;
  }
  return `<div class="cal-wd">${["Пн","Вт","Ср","Чт","Пт","Сб","Нд"].map(w=>`<span>${w}</span>`).join("")}</div>
    <div class="cal-g${plan?" plan-g":""}">${h}</div>`;
}

/* Прикидка зберігається (S.plan), але видно її лише у вікні «Прикинути ЗП».
   У даних — дати «YYYY-MM-DD»: null (за шаблоном) або свій час; ще шаблон і
   своя ставка, якщо їх задали. Реальна завершена зміна перекриває план на
   свій день, а минулий день без зміни вже не рахується: зміни тоді не було. */
function planState(){
  if(!S.plan) S.plan = {days:{}, tpl:null, rate:null};
  return S.plan;
}
/* Шаблон за замовчуванням — найчастіший час повних змін за два місяці,
   округлений до 15 хв; якщо таких немає — 06:15–13:45. Поки свого шаблону
   не задали, він підлаштовується сам. */
function planTemplate(){
  const r15 = ts => { const d = new Date(ts); const m = Math.round((d.getHours()*60+d.getMinutes())/15)*15 % 1440;
    return pad2(Math.floor(m/60))+":"+pad2(m%60); };
  const since = now() - 60*86400000, cnt = {};
  for(const s of S.shifts) if(s.end && s.start>=since && s.end-s.start>=6*3600000){
    const k = r15(s.start)+"-"+r15(s.end); cnt[k] = (cnt[k]||0)+1;
  }
  const best = Object.entries(cnt).sort((a,b) => b[1]-a[1])[0];
  const [from,to] = (best ? best[0] : "06:15-13:45").split("-");
  return {from, to};
}
const planTpl = () => planState().tpl || planTemplate();
/* Сіра ставка — реальна zł/год за картони по всіх відділах разом. Якщо в
   місяці ще немає змін — з останнього місяця, де вони були. Рахується щоразу
   при відкритті, тож без своєї ставки завжди актуальна. */
function planAvgRate(ym){
  for(let i=0, m=ym; i<12; i++, m=shiftMonth(m,-1)){
    const M = monthCalc(m);
    if(M.workMs>0) return M.pay/(M.workMs/3600000);
  }
  return 0;
}
/* Години між «06:15» і «13:45»; через північ — теж. */
function planHours(x){
  const t = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s||""); return m ? +m[1]*60 + +m[2] : null; };
  const a = t(x.from), b = t(x.to);
  if(a==null || b==null) return 0;
  return ((b-a+1440) % 1440)/60;
}
const doneDates = () => new Set(S.shifts.filter(s => s.end).map(s => s.date));
/* Дні плану, що ще в силі, у місяці ym: { число: null | {from,to} }. */
function planLive(ym){
  const days = planState().days, today = dkey(now()), done = doneDates(), out = {};
  for(const ds in days)
    if(ds.slice(0,7)===ym && ds>=today && !done.has(ds)) out[+ds.slice(8)] = days[ds];
  return out;
}
/* Прибирає з даних те, що вже не в силі, щоб план не розростався. */
function planPrune(){
  if(!S.plan) return false;
  const today = dkey(now()), done = doneDates();
  let changed = false;
  for(const ds of Object.keys(S.plan.days))
    if(ds<today || done.has(ds)){ delete S.plan.days[ds]; changed = true; }
  return changed;
}
/* Реальний розрахунок місяця (картони, доплата, карти бленду, витрати)
   плюс план: години × (ставка + доплата за годину). */
function planCalc(){
  const p = ui.plan, pl = planState(), M = monthCalc(p.ym);
  const rate = pl.rate!=null ? pl.rate : p.avg, live = planLive(p.ym), tpl = planTpl();
  let hrs = 0;
  for(const d in live) hrs += planHours(live[d] || tpl);
  const add = hrs*(rate+HOUR_BONUS);
  return {M, rate, hrs, cnt:Object.keys(live).length, add, total:M.total+add, live, tpl};
}
const planKey = d => ui.plan.ym+"-"+pad2(d);
function openPlan(){
  if(planPrune()) save();
  ui.plan = {ym:ui.month, sel:0, avg:planAvgRate(ui.month), skip:null};
  openSheet("plan");
}
/* Перемальовує лише суму, розклад і календар — поля, в які саме пишуть,
   не чіпає, щоб не губився курсор. */
function paintPlan(){
  const p = ui.plan; if(!p || ui.sheet!=="plan") return;
  const c = planCalc(), pl = planState();
  document.getElementById("plTotal").textContent = "≈ "+money(c.total);
  document.getElementById("plBreak").innerHTML = `
    <div><span>Вже зароблено</span><b class="num">${money(c.M.pay+c.M.bonus)}</b></div>
    ${c.M.penSum ? `<div><span>Карти бленду</span><b class="num">${money(-c.M.penSum)}</b></div>` : ""}
    ${c.M.expSum ? `<div><span>Витрати</span><b class="num">${money(-c.M.expSum)}</b></div>` : ""}
    <div><span>План · ${c.cnt} ${plural(c.cnt,"зміна","зміни","змін")} · ${dur(c.hrs*3600000)}</span><b class="num">+${money(c.add)}</b></div>`;
  document.getElementById("plRateLab").textContent = pl.rate!=null ? "своя" : "сіра — середня";
  document.getElementById("plGrid").innerHTML = calGrid(p.ym, c.live, p.sel);
  document.getElementById("plClear").hidden = !c.cnt;
  const info = document.getElementById("plDayInfo");
  if(info){
    const h = planHours(c.live[p.sel] || c.tpl);
    info.textContent = dur(h*3600000)+" · ≈ "+money(h*(c.rate+HOUR_BONUS));
  }
}
/* Свій час для затиснутого дня — окремо, бо в цих полях пишуть. */
function renderPlanDay(){
  const p = ui.plan, box = document.getElementById("plDay"); if(!p || !box) return;
  const live = planLive(p.ym);
  if(!p.sel || !(p.sel in live)){ box.innerHTML = ""; return; }
  const x = live[p.sel] || planTpl(), ds = planKey(p.sel);
  box.innerHTML = `<div class="pday">
    <div class="pday-h"><b>${WD[new Date(ds+"T12:00:00").getDay()]} ${dLabel(ds)}</b><span id="plDayInfo"></span></div>
    <div class="frow">
      <label class="field"><div class="lab">Початок</div><input type="time" class="mid" id="plDFrom" value="${x.from}"></label>
      <label class="field"><div class="lab">Кінець</div><input type="time" class="mid" id="plDTo" value="${x.to}"></label>
    </div>
    <button class="altbtn neg" data-act="pdayrm">Прибрати з плану</button>
  </div>`;
}
function onPlanInput(ev){
  const p = ui.plan, pl = planState(), id = ev.target.id; if(!p) return;
  if(id==="plFrom" || id==="plTo"){
    const f = document.getElementById("plFrom").value, t = document.getElementById("plTo").value;
    if(!f || !t) return;
    pl.tpl = {from:f, to:t};
    if(p.sel && pl.days[planKey(p.sel)]===null){      /* день за шаблоном — його поля теж слідом */
      const a = document.getElementById("plDFrom"), b = document.getElementById("plDTo");
      if(a && b){ a.value = f; b.value = t; }
    }
  } else if(id==="plRate"){
    const n = parseNum(ev.target.value);
    pl.rate = n>0 ? n : null;             /* стер — знову сіра актуальна середня */
  } else if(id==="plDFrom" || id==="plDTo"){
    const f = document.getElementById("plDFrom").value, t = document.getElementById("plDTo").value, k = planKey(p.sel);
    if(!f || !t || !(k in pl.days)) return;
    pl.days[k] = {from:f, to:t};
  } else return;
  save(); paintPlan();
}
/* Затиснув день — свій час. Ігноруємо лише той дотик, яким закінчився
   сам затиск (на тому ж дні); наступні тики — звичайні. */
let planPress = null;
document.addEventListener("pointerdown", ev => {
  const el = ev.target.closest(".plan-g [data-act='pday']"); if(!el) return;
  clearTimeout(planPress);
  planPress = setTimeout(() => {
    const p = ui.plan; if(!p) return;
    const d = +el.dataset.v, pl = planState(), k = planKey(d);
    p.skip = {d, until:Date.now()+1500};   /* відпускання пальця — не тик */
    if(!(k in pl.days)) pl.days[k] = null;
    p.sel = d; save(); renderPlanDay(); paintPlan();
    try{ navigator.vibrate && navigator.vibrate(15); }catch(e){}
  }, 450);
});
for(const t of ["pointerup","pointercancel"]) document.addEventListener(t, () => clearTimeout(planPress));
document.addEventListener("contextmenu", ev => { if(ev.target.closest(".plan-g")) ev.preventDefault(); });

/* ============ бленди ============ */
/* Бленди живуть у межах свого місяця: наприкінці місяця вони закриваються,
   а наступний починає список із чистого аркуша. Тому й бленди, і зміни,
   з яких набігають картони, беремо тільки за цей місяць. */
function blendRows(ym){
  const mine = S.blends.filter(b => b.date.slice(0,7)===ym)
                       .sort((a,b)=>a.date.localeCompare(b.date));
  if(!mine.length) return [];
  /* У бленд іде вся сума картонів місяця, з 1 числа — дата бленду на це
     не впливає. Кілька блендів беруть з цієї суми по черзі, по 3000. */
  const rep = reportOf(ym);
  let left = rep ? Object.values(rep.depts).reduce((a,d) => a + d.qty, 0) : 0;
  for(const s of S.shifts)
    if(s.date.slice(0,7)===ym && !coveredBy(rep, s)) left += calc(s).qty;
  return mine.map(bl => {
    const done = Math.min(BLEND_QTY, left);
    left -= done;
    return {bl, done, closed: done>=BLEND_QTY};
  });
}

/* ============ дії ============ */
function startShift(dept){
  const t = now();
  S.settings.lastDept = dept;
  S.shifts.unshift({id:uid(), date:dkey(t), start:t, end:null,
    legs:[{id:uid(), dept, start:t, end:null, cartons:[]}], blocks:[]});
  save(); render();
}
function addOrder(q){
  const sh = activeShift(); if(!sh || !(q>0)) return;
  const leg = sh.legs[sh.legs.length-1], o = {id:uid(), qty:q, ts:now()};
  leg.cartons.push(o);
  save(); render();
  /* Побив рекорд відділу — пропонуємо записати, скільки в ньому позицій.
     Порівнюємо з усіма замовленнями, і сьогоднішніми теж. Але лише коли
     відділ уже має історію (хоч одну завершену зміну з замовленнями):
     інакше в першу ж зміну кожне більше замовлення вважалось би рекордом. */
  const prev = bestOrder(leg.dept, o.id);
  const known = S.shifts.some(s => s.end && s.legs.some(l => l.dept===leg.dept && l.cartons.length));
  if(prev && known && q>prev.v){ ui.ctx = {id:o.id, prev}; openSheet("rec"); }
}
/* Найбільше замовлення відділу за весь час, крім одного. Рівне не перебиває:
   дата лишається за першим. */
function bestOrder(dept, exceptId){
  let best = null;
  for(const s of S.shifts) for(const l of s.legs) if(l.dept===dept) for(const o of l.cartons)
    if(o.id!==exceptId && o.qty>0 && (!best || o.qty>best.v || (o.qty===best.v && s.date<best.date)))
      best = {v:o.qty, date:s.date};
  return best;
}
/* Будь-яке замовлення за id — з його зміною й відділом. */
function findOrderAll(id){
  for(const s of S.shifts) for(const leg of s.legs){
    const c = leg.cartons.find(o => o.id===id);
    if(c) return {s, leg, c};
  }
  return null;
}
/* «324 (70)»: позиції сірим поруч із картонами, якщо їх вписали. */
const posTag = p => p ? ` <small class="rpos">(${p})</small>` : "";
/* Замовлення поточної зміни разом із відділом, де воно взяте. */
function findOrder(id){
  const sh = activeShift(); if(!sh) return null;
  for(const leg of sh.legs){
    const i = leg.cartons.findIndex(c=>c.id===id);
    if(i>=0) return {leg, i, c:leg.cartons[i]};
  }
  return null;
}
/* Видаляє лише через підтвердження (doconfirm): одним випадковим дотиком
   по ✕ у кишені замовлення зникати не повинно. */
function delOrder(id){
  const f = findOrder(id);
  if(f) f.leg.cartons.splice(f.i, 1);
}
/* Завершує блок, що триває. Починається блок лише через startBlock(). */
function endBlock(){
  const sh = activeShift(); if(!sh) return;
  const open = sh.blocks.find(b=>b.end==null);
  if(open){ open.end = now(); save(); render(); }
}
function lastOrderTs(sh){
  let t = 0;
  for(const leg of sh.legs) for(const c of leg.cartons) if(c.ts > t) t = c.ts;
  return t;
}
/* Найраніше, звідки можна почати блок: не раніше початку зміни, кінця
   попереднього блоку й останнього замовлення — тоді ти ще працював.
   Це ж і час за замовчуванням: сиділи без роботи з останнього замовлення,
   поки не сказали йти блокуватись — ці хвилини теж блок. */
function blockFloor(sh){
  let t = Math.max(sh.start, lastOrderTs(sh));
  for(const b of sh.blocks) if(b.end && b.end > t) t = b.end;
  return Math.min(t, now());
}
function startBlock(from){
  const sh = activeShift(); if(!sh || isBlocked()) return;
  sh.blocks.push({id:uid(), start:from, end:null});
  save(); closeSheet(); render();
}
const isBlocked = () => { const sh = activeShift(); return !!(sh && sh.blocks.find(b=>b.end==null)); };

function switchDept(dept){
  const sh = activeShift(); if(!sh) return;
  const leg = sh.legs[sh.legs.length-1];
  if(leg.dept===dept){ closeSheet(); return; }
  /* Поки за зміну не взято жодного замовлення, час іде туди, де ти його
     врешті візьмеш: відбився на своєму відділі, нічого взяти не встиг,
     перекинули на інший — усі ці хвилини рахуються новому відділу.
     Щойно перше замовлення взято, відділи вже діляться відрізками. */
  if(sh.legs.length===1 && leg.cartons.length===0){
    leg.dept = dept;
  } else {
    const t = now();
    leg.end = t;
    sh.legs.push({id:uid(), dept, start:t, end:null, cartons:[]});
  }
  S.settings.lastDept = dept;
  save(); closeSheet(); render();
}
function finishShift(startStr, endStr){
  const sh = activeShift(); if(!sh) return;
  if(startStr){
    const ns = timeStart(sh.start, startStr);
    if(ns){
      sh.start = ns; sh.date = dkey(ns);
      /* Зсунули початок назад — ці хвилини належать першому відділу зміни. */
      sh.legs[0].start = Math.min(sh.legs[0].start, ns);
      for(const b of sh.blocks) if(b.start<ns) b.start = ns;
    }
  }
  /* Фіксуємо планки на момент завершення: сума зміни в історії не має
     пливти, коли пізніше місячний відсоток перескочить на іншу планку.
     Рахуємо до sh.end — тоді сама зміна у статистику ще не входить. */
  sh.tiers = shiftTiers(sh);
  let e = now();
  if(endStr){ const ne = timeEnd(sh.start, endStr); if(ne) e = ne; }
  if(e < sh.start) e = sh.start;
  sh.end = e;
  /* Відрізки не мають вилазити за межі зміни — інакше їхній час не зійдеться
     з тривалістю (кінець зміни може виявитись раніший за останнє перекидання). */
  for(const leg of sh.legs){
    if(!leg.end) leg.end = e;
    if(leg.start < sh.start) leg.start = sh.start;
    if(leg.start > e) leg.start = e;
    if(leg.end > e) leg.end = e;
  }
  for(const b of sh.blocks) if(b.end==null) b.end = e;
  save(); closeSheet(); render();
}
function onDate(refTs, str){
  const m = /^(\d{1,2}):(\d{2})$/.exec(str||""); if(!m) return null;
  const d = new Date(refTs); d.setHours(+m[1], +m[2], 0, 0); return d.getTime();
}
function timeStart(refTs, str){
  let ts = onDate(refTs, str); if(ts==null) return null;
  if(ts > now()+60000) ts -= 86400000;
  return ts;
}
function timeEnd(startTs, str){
  let ts = onDate(startTs, str); if(ts==null) return null;
  if(ts < startTs) ts += 86400000;
  return ts;
}

/* ============ тема ============ */
function applyTheme(){
  try{ document.documentElement.dataset.theme = S.settings.theme; }catch(e){}
}

/* ============ рендер ============ */
function render(){
  document.getElementById("app").innerHTML =
    `<div class="page" id="page">` + pageHtml() + `</div>`;
  document.getElementById("dockHost").innerHTML = dockHtml();
  const page = document.getElementById("page"), dock = document.querySelector(".dock");
  paintChart();
  requestAnimationFrame(()=>{ page.style.paddingBottom = (dock.offsetHeight + 26) + "px"; });
}

function pageHtml(){
  return ui.tab==="shift" ? viewShift()
       : ui.tab==="hist"  ? viewHist()
       : ui.tab==="month" ? viewMonth()
       : viewSettings();
}

/* ---------- Зміна ---------- */
function viewShift(){
  const sh = activeShift();
  if(!sh) return idleShift();
  const c = calc(sh);
  const dept = sh.legs[sh.legs.length-1].dept;
  const blocked = isBlocked();

  const orders = [];
  for(let i=sh.legs.length-1;i>=0;i--){
    const L = sh.legs[i];
    for(let j=L.cartons.length-1;j>=0;j--) orders.push({c:L.cartons[j], dept:L.dept});
  }

  return `
  <div class="shiftcard">
    ${blocked?`<div class="stripes"></div>`:""}
    <div class="deptline">
      <div class="cur">${dept}</div>
      ${blocked?`<div class="pill">заблоковано</div>`:""}
    </div>
    <div class="bigrow ${c.rows.length>1?"split":""}">
      <div class="bigcol">
        <div class="bignum">${nf(c.qty)}</div>
        <div class="bigcap">картонів за зміну</div>
      </div>
      ${c.rows.length>1 ? `<div class="brk">
        ${c.rows.map(r=>`<div><span>${r.dept}</span><b>${nf(r.qty)}</b></div>`).join("")}
      </div>` : ""}
    </div>
    <div class="tiles">
      <button class="tile" data-act="sheet" data-v="start">
        <div class="lab">Робота</div>
        <div class="val num" id="liveWork">${dur(c.workMs)}</div>
      </button>
      <div class="tile">
        <div class="lab">Блок</div>
        <div class="val num ${c.blockMs>0?"":"off"}" id="liveBlock">${dur(c.blockMs)}</div>
      </div>
    </div>
  </div>

  <div class="orders">
    ${orders.length ? orders.map(o=>`<div class="order">
      <span class="t">${hhmm(o.c.ts)}</span>
      <span class="d">${o.dept}</span>
      <span class="q">${nf(o.c.qty)}</span>
      <button class="x" data-act="ask" data-v="order:${o.c.id}" aria-label="Видалити">✕</button>
    </div>`).join("") : `<div class="blank">Замовлень ще немає</div>`}
  </div>

  <button class="snapbtn" data-act="snapshot">Зведення</button>`;
}

function idleShift(){
  return `
  <div class="h1">Нова зміна</div>
  <div class="grid2">
    ${DEPTS.map(d=>`<button class="chip ${S.settings.lastDept===d?"on":""}" data-act="pickdept" data-v="${d}">
      <div class="id">${d}</div><div class="sub">${normOf(d)}/год</div>
    </button>`).join("")}
  </div>`;
}

/* ---------- нижня панель ---------- */
/* Свої іконки, бо ⏸ і ▶ на Android малюються кольоровими емодзі. */
const I_PAUSE = '<svg class="gi" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx=".8"/><rect x="7" y="1.5" width="3" height="9" rx=".8"/></svg>';
const I_PLAY  = '<svg class="gi" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.6 10.4 6 3 10.4z"/></svg>';

function dockHtml(){
  const sh = activeShift();
  let actions = "";
  if(ui.tab==="shift"){
    if(!sh){
      actions = `<div class="actions">
        <button class="mainbtn start" data-act="startshift">Почати · ${hhmm(now())}</button>
      </div>`;
    } else {
      const blocked = isBlocked();
      actions = `<div class="actions">
        <button class="mainbtn ${blocked?"hold":""}" data-act="${blocked?"block":"sheet"}" data-v="order">
          ${blocked?"Продовжити роботу":"+ Замовлення"}</button>
        <div class="subrow">
          <button class="subbtn" data-act="sheet" data-v="dept">Відділ</button>
          <button class="subbtn" data-act="block">${blocked?I_PLAY+"Продовжити":I_PAUSE+"Блокування"}</button>
          <button class="subbtn" data-act="sheet" data-v="finish">Завершити</button>
        </div>
      </div>`;
    }
  }
  const tabs = [["shift","Зміна"],["hist","Історія"],["month","Статистика"],["rates","Налаштування"]];
  return `<div class="dock">${actions}
    <div class="tabs">
      ${tabs.map(([id,label])=>`<button class="tab" data-act="tab" data-v="${id}"
        aria-current="${ui.tab===id}"><span>${label}</span><i></i></button>`).join("")}
    </div>
  </div>`;
}

/* ---------- Історія ---------- */
function viewHist(){
  /* Рахуємо кожну зміну один раз і передаємо далі: підсумок місяця й рядок
     дня потребують того самого calc(). */
  const done = S.shifts.filter(s=>s.end).sort((a,b)=>b.start-a.start).map(s=>({s, c:calc(s)}));
  if(!done.length) return `<div class="h1">Історія</div><div class="blank">Завершених змін ще немає</div>`;
  const byMonth = {};
  for(const it of done){ const k=it.s.date.slice(0,7); (byMonth[k]=byMonth[k]||[]).push(it); }
  return `<div class="h1">Історія</div>` + Object.keys(byMonth).sort().reverse().map(k=>{
    const arr = byMonth[k];
    const q = arr.reduce((a,it)=>a+it.c.qty,0);
    const [y,m] = k.split("-");
    return `<div class="mgroup">
      <div class="mgroup-head"><span>${MONTHS[+m-1]} ${y}</span><b>${nf(q)} карт.</b></div>
      ${arr.map(it=>dayRow(it.s, it.c)).join("")}
    </div>`;
  }).join("");
}

function dayRow(s,c){
  const d = new Date(s.date+"T12:00:00");
  return `<div class="srow">
    <button data-act="openday" data-v="${s.id}">
      <span class="s-left">
        <span class="s-dow">${WD[d.getDay()]}</span>
        <span class="s-date">${dLabel(s.date)}</span>
      </span>
      <span class="s-right">
        <span class="s-qty">${nf(c.qty)}</span>
        <span class="s-meta">картонів</span>
      </span>
    </button>
    ${ui.openDay===s.id?dayDetail(s,c):""}
  </div>`;
}

/* Запас часу: скільки ще можна простояти без жодного картону, поки відсоток
   відділу не впаде до 100%. Тобто скільки годин заняли б ці картони за
   нормою, мінус скільки на них уже пішло. Нижче 100% запасу немає.
   Те саме і для зміни у «Зведенні», і для місяця в картці відділу. */
function reserveMs(r){
  return r.norm>0 && r.pct>=100 ? r.qty/normOf(r.dept)*3600000 - r.workMs : null;
}

/* Навпаки, нижче 100%: скільки картонів треба зробити просто зараз, щоб
   повернути відділ до 100%. Вгору до цілого; мізерний допуск — щоб похибка
   ділення не додала зайвий картон. */
function shortQty(r){
  return r.norm>0 && r.pct<100 ? Math.max(1, Math.ceil(r.norm - r.qty - 1e-6)) : 0;
}
function reserveCell(r){
  const res = reserveMs(r), n = shortQty(r);
  return res!=null ? `<td class="res">+${dur(res)}</td>`
    : n ? `<td class="res">−${nf(n)} карт.</td>` : `<td class="res-no">—</td>`;
}

/* Норма, як її рахує видайність: фактичні картони за годину. Сміттєве число
   перших секунд ховаємо так само, як дикий відсоток. */
function tempoNum(r){
  const t = r.workMs>0 ? Math.round(r.qty/(r.workMs/3600000)) : null;
  return t==null ? "—" : t>=1000 ? "999+" : t;
}

/* Розклад по відділах — однаковий у деталях зміни та у зведенні під час зміни.
   Запас — лише у зведенні: в історії зміна вже закрита, і запасати нічого. */
function deptTable(c, withReserve){
  return `<div class="tblwrap"><table class="tbl">
    <thead><tr><th>Відділ</th><th>Карт</th><th>Час</th><th>Норма</th><th>%</th>${withReserve?"<th>Запас</th>":""}</tr></thead>
    <tbody>
      ${c.rows.filter(r=>r.qty>0||r.workMs>60000).map(r=>`<tr>
        <td>${r.dept}</td><td>${nf(r.qty)}</td><td>${dur(r.workMs)}</td><td>${tempoNum(r)}</td>
        <td style="color:${tone(r.pct)}">${r.norm>0?pctNum(r.pct)+"%":"—"}</td>${withReserve ? reserveCell(r) : ""}</tr>`).join("")}
    </tbody>
  </table></div>`;
}

const earnedRow = v => `<div class="earned"><span>Зароблено</span><b class="num">${money(v)}</b></div>`;

function dayDetail(s,c){
  return `<div class="detail">
    ${deptTable(c)}
    ${s.tiers ? earnedRow(shiftPay(c, s.tiers)) : ""}
    <div class="dmeta"><span>${hhmm(s.start)}–${hhmm(s.end)}</span><span>блок ${dur(c.blockMs)}</span></div>
    <div class="dactions">
      <button class="delbtn" data-act="ask" data-v="shift:${s.id}">Видалити зміну</button>
      <button class="detbtn" data-act="dayview" data-v="${s.id}">Детально</button>
    </div>
  </div>`;
}

/* Хронологія зміни: початок, відділи з їхніми замовленнями, блоки, кінець.
   Початок завжди першим, кінець — останнім, хоч би що там з поправленим
   часом; решта — за часом, і на ту саму хвилину відділ іде перед замовленням. */
function shiftEvents(s){
  const mid = [];
  s.legs.forEach((l,i) => mid.push({t: i===0 ? s.start : l.start, r:0, k:"dept", dept:l.dept}));
  for(const l of s.legs) for(const o of l.cartons) mid.push({t:o.ts, r:1, k:"order", qty:o.qty, pos:o.pos});
  for(const b of s.blocks){
    const e = b.end==null ? (s.end || now()) : b.end;
    mid.push({t:b.start, r:1, k:"block", end:e});
  }
  mid.sort((a,b) => a.t-b.t || a.r-b.r);
  return [{t:s.start, k:"start"}, ...mid].concat(s.end ? [{t:s.end, k:"end"}] : []);
}
function timelineHtml(s){
  const row = (cls, t, label, val) =>
    `<tr class="${cls}"><td>${hhmm(t)}</td><td>${label}</td><td>${val}</td></tr>`;
  return `<div class="tblwrap"><table class="tbl tl"><tbody>${shiftEvents(s).map(e =>
      e.k==="start" ? row("tl-edge", e.t, "Початок", "")
    : e.k==="end"   ? row("tl-edge", e.t, "Кінець", "")
    : e.k==="dept"  ? row("tl-dept", e.t, "Відділ "+esc(e.dept), "")
    : e.k==="block" ? row("tl-block", e.t, "Блок до "+hhmm(e.end), dur(e.end-e.t))
    :                 row("tl-order", e.t, "", nf(e.qty)+posTag(e.pos))
  ).join("")}</tbody></table></div>`;
}

/* ---------- Статистика ---------- */
function viewMonth(){
  if(!ui.month) ui.month = ymOf(new Date());
  const [y,m] = ui.month.split("-").map(Number);
  const M = monthCalc(ui.month);
  const rep = reportOf(ui.month);
  const repQty = rep ? Object.values(rep.depts).reduce((a,d)=>a+d.qty,0) : 0;
  const repH = rep ? Object.values(rep.depts).reduce((a,d)=>a+d.h,0) : 0;
  const bl = blendRows(ui.month);
  /* Скільки картонів ще бракує, щоб до кінця місяця закрились усі бленди.
     Лише для поточного місяця: минулий уже не доробиш. */
  const short = ui.month===ymOf(new Date()) ? bl.reduce((a,r)=>a + BLEND_QTY - r.done, 0) : 0;
  const marks = [[66.7,"100"],[76.7,"115"],[86.7,"130"]];

  return `
  <div class="monthnav">
    <button data-act="mon" data-v="${shiftMonth(ui.month,-1)}">‹</button>
    <div class="title">${MONTHS[m-1]} ${y}</div>
    <button data-act="mon" data-v="${shiftMonth(ui.month,1)}">›</button>
  </div>

  <div class="stats3">
    <div><div class="lab">Картони</div><div class="val num">${nf(M.qty)}</div></div>
    <div><div class="lab">Робота</div><div class="val num">${dur(M.workMs)}</div></div>
    <div><div class="lab">Блок</div><div class="val num off">${dur(M.blockMs)}</div></div>
  </div>

  <div class="dcards">
    ${M.rows.length ? M.rows.map(r=>`
    <div class="dcard">
      <div class="dc-head">
        <span class="dc-leftcol">
          <span class="dc-left">
            <span class="dc-id">${r.dept}</span>
            <span class="dc-qty num">${nf(r.qty)} карт.</span>
          </span>
          ${reserveMs(r)!=null ? `<span class="dc-hour num">запас +${dur(reserveMs(r))}</span>` : ""}
        </span>
        <span class="dc-right">
          <span class="dc-money num">${money(r.pay)}</span>
          <span class="dc-hour num">${r.workMs>0 ? dec(r.hourly,2)+" zł/год" : "—"}</span>
        </span>
      </div>
      <div class="dc-more">
        <div class="stats3">
          <div><div class="lab">Темп</div><div class="val num">${Math.round(r.tempo)}<i>/год</i></div></div>
          <div><div class="lab">Час</div><div class="val num">${dur(r.workMs)}</div></div>
          <div><div class="lab">Норма</div><div class="val num" style="color:${tone(r.pct)}">${r.norm>0?pctNum(r.pct)+"%":"—"}</div></div>
        </div>
        <div class="dc-bar"><span style="width:${Math.min(100, r.norm>0?r.pct/150*100:0).toFixed(1)}%;background:${tone(r.pct)}"></span></div>
        <div class="dc-marks">${marks.map(([at,l])=>`<span style="left:${at}%">${l}</span>`).join("")}</div>
        <div class="dc-formula">${r.formula}</div>
      </div>
    </div>`).join("") : `<div class="blank">За цей місяць змін немає</div>`}
  </div>

  <div class="sect">
    <div class="sect-head"><span>Видайність</span><button data-act="sheet" data-v="report">${rep?"Змінити":"Внести"}</button></div>
    ${rep ? `<div class="prow">
      <span class="date">${repSpan(rep.through)} · ${nf(repQty)} карт. · ${dur(repH*3600000)}</span>
      <button class="rowx" data-act="ask" data-v="report:${rep.ym}" aria-label="Видалити">✕</button>
    </div>` : ""}
  </div>

  <div class="sect">
    <div class="sect-head"><span>Бленди</span><button data-act="sheet" data-v="blend">+ Бленд</button></div>
    ${bl.map(r=>`<div class="brow">
      <div class="line">
        <span class="date">${dLabel(r.bl.date)}${r.bl.note?" · "+esc(r.bl.note):""}</span>
        <span class="line" style="gap:10px">
          <span class="prog num">${nf(r.done)} / ${nf(BLEND_QTY)}</span>
          <button class="rowx" data-act="delblend" data-v="${r.bl.id}" aria-label="Видалити">✕</button>
        </span>
      </div>
      <div class="bar"><span class="${r.closed?"done":""}" style="width:${(r.done/BLEND_QTY*100).toFixed(1)}%"></span></div>
    </div>`).join("")}
    ${short>0 ? `<div class="bshort"><span>Щоб закрити всі до кінця місяця</span><b class="num">ще ${nf(short)} карт.</b></div>` : ""}
  </div>

  <div class="sect">
    <div class="sect-head"><span>Карти бленду</span><button data-act="sheet" data-v="pen">+ Штраф</button></div>
    ${M.pen.map(p => moneyRow(p, "delpen", "neg")).join("")}
  </div>

  <div class="sect">
    <div class="sect-head"><span>Витрати</span><button data-act="sheet" data-v="exp">+ Витрата</button></div>
    ${M.exp.map(p => moneyRow(p, "delexp", "")).join("")}
  </div>

  <div class="payout">
    <div class="lab">До виплати</div>
    <div class="val num">${money(M.total)}</div>
    <div class="sub">${S.settings.rate==="n"?"netto":"brutto"}</div>
    ${M.workMs>0 || M.penSum || M.expSum ? `<div class="pbreak">
      <div><span>Картони</span><b class="num">${money(M.pay)}</b></div>
      <div><span>Години ${dur(M.workMs)} × ${dec(HOUR_BONUS,2)}</span><b class="num">+${money(M.bonus)}</b></div>
      ${M.penSum ? `<div><span>Карти бленду</span><b class="num">${money(-M.penSum)}</b></div>` : ""}
      ${M.expSum ? `<div><span>Витрати</span><b class="num">${money(-M.expSum)}</b></div>` : ""}
    </div>` : ""}
  </div>

  <div class="sect">
    <div class="sect-head"><span>Календар</span>${ui.month>=ymOf(new Date()) ? `<button data-act="plan">Прикинути ЗП</button>` : ""}</div>
    ${calGrid(ui.month)}
  </div>

  ${normChart(ui.month)}

  ${recordsHtml()}`;
}
/* Рядок штрафу чи витрати. Червоний лише штраф: витрата — не покарання. */
function moneyRow(p, delAct, cls){
  return `<div class="prow">
      <span class="date">${dLabel(p.date)}${p.note?" · "+esc(p.note):""}</span>
      <span class="line" style="display:flex;align-items:baseline;gap:10px">
        <span class="amt num ${cls}">${money(-p.amount)}</span>
        <button class="rowx" data-act="${delAct}" data-v="${p.id}" aria-label="Видалити">✕</button>
      </span>
    </div>`;
}
function recordsHtml(){
  /* Рядок рекорду замовлення — кнопка: натиснув, і можна вписати чи
     виправити позиції, якщо тоді пропустив. */
  const R = records(), row = (label, val, date, id) => {
    const open = id ? `<button class="recrow" data-act="recpos" data-v="${id}">` : `<div class="recrow">`;
    return `${open}<span>${label}</span><b class="num">${val}</b><i class="num">${dLabel(date)}.${date.slice(2,4)}</i>${id?"</button>":"</div>"}`;
  };
  const orders = Object.keys(R.orders).sort();
  if(!orders.length && !R.qty && !R.pay) return "";
  return `<div class="sect">
    <div class="sect-head"><span>Рекорди</span></div>
    <div class="recs">
      ${orders.map(d => { const o = R.orders[d]; return row("Замовлення "+d, nf(o.v)+posTag(o.pos), o.date, o.id); }).join("")}
      ${R.qty ? row("Картони за зміну", nf(R.qty.v), R.qty.date) : ""}
      ${R.pay ? row("Гроші за зміну", money(R.pay.v), R.pay.date) : ""}
    </div>
  </div>`;
}
function shiftMonth(ym,delta){
  const [y,m] = ym.split("-").map(Number);
  return ymOf(new Date(y, m-1+delta, 1));
}

/* ---------- Налаштування ---------- */
function viewSettings(){
  const t = S.settings.rate;
  return `
  <div class="h1">Налаштування</div>

  <div class="sect-lab">Ставка</div>
  <div class="seg">
    <button class="segbtn ${t==="n"?"on":""}" data-act="ratetype" data-v="n">Netto</button>
    <button class="segbtn ${t==="b"?"on":""}" data-act="ratetype" data-v="b">Brutto</button>
  </div>

  <div class="sect-lab" style="margin-top:30px">Тема</div>
  <div class="seg">
    <button class="segbtn ${S.settings.theme==="dark"?"on":""}" data-act="theme" data-v="dark">Темна</button>
    <button class="segbtn ${S.settings.theme==="light"?"on":""}" data-act="theme" data-v="light">Світла</button>
  </div>

  <div class="sect-lab" style="margin-top:30px">Норми та ставки</div>
  <div class="rcards">
    ${DEPTS.map(d=>{
      const r = S.rates[d];
      return `<div class="rcard">
        <div class="id">${d}</div>
        <div class="rhead"><span>Поріг</span><span>Карт/год</span><span>zł/карт</span><span>zł/год</span></div>
        ${TIERS.map((tier,i)=>`<div class="rrow">
          <span class="rt">${tier}%</span>
          ${i===0
            ? `<input inputmode="decimal" data-rate="${d}" data-f="norm" data-i="0" value="${normFmt(r.norm[0])}">`
            : `<span class="rfix num">${normFmt(r.norm[i])}</span>`}
          <input inputmode="decimal" data-rate="${d}" data-f="${t}" data-i="${i}" value="${dec(r[t][i],4)}">
          <span class="rfix num">${dec(r.norm[i]*r[t][i], 2)}</span>
        </div>`).join("")}
      </div>`;
    }).join("")}
  </div>

  <div class="sect-lab" style="margin-top:30px">Резервна копія</div>
  <div class="bkbtns">
    <button class="bkbtn" data-act="export">Зберегти файл</button>
    <button class="bkbtn" data-act="pickfile">Відновити з файлу</button>
    <button class="bkbtn neg" data-act="ask" data-v="wipe:">Стерти всі дані</button>
  </div>`;
}

/* ============ шторки ============ */
const SHEET_TITLES = {order:"Замовлення", dept:"Відділ", start:"Початок зміни",
  finish:"Завершити зміну", blend:"Бленд", pen:"Карта бленду", exp:"Витрата", now:"Зведення",
  block:"Блокування", report:"Видайність", plan:"Прикидка ЗП"};

function openSheet(kind){
  ui.sheet = kind; ui.pad = "";
  const c = ui.ctx || {};
  const day = kind==="day" ? S.shifts.find(s=>s.id===c.id) : null;
  const rec = kind==="rec" ? findOrderAll(c.id) : null;
  const title = day ? WD[new Date(day.date+"T12:00:00").getDay()]+" "+dLabel(day.date)
    : rec ? "Рекорд "+esc(rec.leg.dept)
    : kind!=="confirm" ? (SHEET_TITLES[kind] || "")
    : c.type==="wipe"    ? "Стерти всі дані?"
    : c.type==="restore" ? "Відновити "+nShifts(c.count)+"?"
    : c.type==="order"   ? "Видалити замовлення?"
    : c.type==="report"  ? "Видалити видайність?"
    : "Видалити зміну?";
  document.getElementById("sheetHost").innerHTML =
    `<div class="scrim" data-act="scrim"><div class="sheet">
      <div class="sheet-head">
        <div class="sheet-title">${title}</div>
        <button class="sheet-close" data-act="closesheet" aria-label="Закрити">✕</button>
      </div>
      ${sheetBody(kind)}
    </div></div>`;
  if(kind==="report"){ DEPTS.forEach(paintRepNorm); paintRepSpan(); }
  if(kind==="plan"){ renderPlanDay(); paintPlan(); }
}
function closeSheet(){ ui.sheet=null; ui.pad=""; ui.snap=null; ui.plan=null; document.getElementById("sheetHost").innerHTML=""; }

/* Сьогодні — але в межах місяця, який зараз відкритий. Інакше доданий запис
   мовчки зникне: списки блендів і штрафів показують лише свій місяць. */
function defaultDate(){
  const ym = ui.month || ymOf(new Date()), today = dkey(now());
  return today.slice(0,7)===ym ? today : ym+"-01";
}

function sheetBody(kind){
  const sh = activeShift();
  if(kind==="order"){
    const keys = ["1","2","3","4","5","6","7","8","9","00","0","⌫"];
    return `<div class="draft" id="padout">0</div>
      <div class="keys">${keys.map(k=>`<button class="key" data-act="padkey" data-v="${k}">${k}</button>`).join("")}</div>
      <button class="accbtn" data-act="padok">Додати · ${sh?sh.legs[sh.legs.length-1].dept:""}</button>`;
  }
  if(kind==="dept"){
    const cur = sh ? sh.legs[sh.legs.length-1].dept : S.settings.lastDept;
    return `<div class="grid2">
      ${DEPTS.map(d=>`<button class="chip ${cur===d?"on":""}" data-act="setdept" data-v="${d}">
        <div class="id">${d}</div><div class="sub">${normOf(d)}/год</div></button>`).join("")}
    </div>`;
  }
  if(kind==="report"){
    /* «До» — як у самому звіті: «до 18» — це дані по 17-те, а 18-те ще
       рахується зі змін. Перемикач «включно» — для звіту, що вже містить
       сам цей день (скажімо, скинули в останній день місяця).
       Звіт за весь місяць і новий за минулий місяць показуємо як «по
       останнє число включно». Новий за поточний — «до сьогодні»: видайність
       по вчора, а сьогоднішня зміна, що ще триває, рахується сама. */
    const ym = ui.month, rep = reportOf(ym), last = lastDay(ym);
    const incl = rep ? rep.through===last : last < dkey(now());
    const def = !incl ? (rep ? addDays(rep.through, 1) : repBounds(ym, false).max)
              : rep ? rep.through : last;
    const b = repBounds(ym, incl);
    ui.repIncl = incl;
    const txt = n => String(n).replace(".",",");
    return `<label class="field"><div class="lab">Дані до</div>
        <input type="date" id="fDate" value="${def}" min="${b.min}" max="${b.max}"></label>
      <div class="seg repseg">
        <button class="segbtn ${incl?"":"on"}" data-act="repincl" data-v="0">не включно</button>
        <button class="segbtn ${incl?"on":""}" data-act="repincl" data-v="1">включно</button>
      </div>
      <div class="hint" id="repSpan"></div>
      <div class="rhead"><span></span><span>Картони</span><span>Час</span><span>Норма</span></div>
      ${DEPTS.map(d=>{ const v = rep && rep.depts[d]; return `<div class="rrow">
        <span class="rt">${d}</span>
        <input inputmode="decimal" data-rep="${d}" data-k="q" value="${v?txt(v.qty):""}" aria-label="${d} картони">
        <input inputmode="decimal" data-rep="${d}" data-k="h" value="${v?dec(v.h,2):""}" aria-label="${d} час">
        <span class="rfix num" id="repn${d}">—</span>
      </div>`; }).join("")}
      <button class="accbtn sm" data-act="doreport">Зберегти</button>`;
  }
  if(kind==="block"){
    const last = lastOrderTs(sh), from = blockFloor(sh);
    return `<label class="field"><div class="lab">Блок з</div><input type="time" class="big" id="fA" value="${hhmm(from)}"></label>
      <div class="hint">${last ? "Останнє замовлення о "+hhmm(last) : "Замовлень ще не було — від початку зміни"}</div>
      <button class="accbtn sm" data-act="doblock">Почати блок</button>
      <button class="altbtn" data-act="blocknow">Від зараз · ${hhmm(now())}</button>`;
  }
  if(kind==="start"){
    return `<label class="field"><input type="time" class="big" id="fA" value="${hhmm(sh.start)}"></label>
      <button class="accbtn sm" data-act="savestart">Зберегти</button>`;
  }
  if(kind==="finish"){
    const c = calc(sh);
    return `<div class="finhead">
        <div class="n">${nf(c.qty)}</div>
        <div class="c">картонів<br>робота ${dur(c.workMs)} · блок ${dur(c.blockMs)}</div>
      </div>
      <div class="frow">
        <label class="field"><div class="lab">Початок</div><input type="time" class="mid" id="fA" value="${hhmm(sh.start)}"></label>
        <label class="field"><div class="lab">Кінець</div><input type="time" class="mid" id="fB" value="${hhmm(now())}"></label>
      </div>
      <button class="accbtn sm" data-act="dofinish">Завершити зміну</button>`;
  }
  if(kind==="blend"){
    return `<label class="field"><div class="lab">Дата</div><input type="date" id="fDate" value="${defaultDate()}"></label>
      <label class="field"><div class="lab">Примітка</div><input type="text" id="fNote"></label>
      <button class="accbtn sm" data-act="doblend">Додати бленд</button>`;
  }
  if(kind==="pen" || kind==="exp"){
    return `<label class="field"><div class="lab">Сума, zł</div><input class="money" inputmode="decimal" id="fAmount"></label>
      <label class="field"><div class="lab">Дата</div><input type="date" id="fDate" value="${defaultDate()}"></label>
      <label class="field"><div class="lab">Примітка</div><input type="text" id="fNote"></label>
      ${kind==="pen"
        ? `<button class="accbtn sm" data-act="dopen">Додати штраф</button>`
        : `<button class="accbtn sm" data-act="doexp">Додати витрату</button>`}`;
  }
  if(kind==="plan"){
    const p = ui.plan; if(!p) return "";
    const pl = planState(), tpl = planTpl();
    return `<div class="est-top">
        <div class="lab">Орієнтовно за ${MONTHS[+p.ym.slice(5)-1].toLowerCase()}</div>
        <div class="val num" id="plTotal"></div>
      </div>
      <div class="pbreak" id="plBreak"></div>
      <div class="est-set">
        <div class="frow">
          <label class="field"><div class="lab">Шаблон · початок</div><input type="time" class="mid" id="plFrom" value="${tpl.from}"></label>
          <label class="field"><div class="lab">Кінець</div><input type="time" class="mid" id="plTo" value="${tpl.to}"></label>
        </div>
        <div class="est-row"><span>Ставка, zł/год <small id="plRateLab"></small></span>
          <input id="plRate" inputmode="decimal" placeholder="${dec(p.avg,2)}" value="${pl.rate!=null?dec(pl.rate,2):""}" aria-label="Ставка"></div>
      </div>
      <div id="plGrid"></div>
      <div id="plDay"></div>
      <button class="altbtn" id="plClear" data-act="planclear">Очистити план</button>
      <div class="est-note">Тик — зміна за шаблоном, ще тик — прибрати, затисни — свій час.</div>`;
  }
  if(kind==="rec"){
    /* Одразу після рекорду — з попереднім для порівняння й «Пропустити»;
       з рекордів у статистиці — з датою й «Скасувати». */
    const f = findOrderAll((ui.ctx||{}).id); if(!f) return "";
    const p = (ui.ctx||{}).prev;
    const sub = p ? "попереднє — "+nf(p.v)+", "+dLabel(p.date) : "від "+dLabel(f.s.date)+"."+f.s.date.slice(2,4);
    return `<div class="finhead"><div class="n">${nf(f.c.qty)}</div>
        <div class="c">найбільше замовлення на ${esc(f.leg.dept)}<br>${sub}</div></div>
      <label class="field"><div class="lab">Скільки позицій?</div>
        <input class="big" id="fPos" inputmode="numeric" placeholder="—" value="${f.c.pos||""}"></label>
      <button class="accbtn sm" data-act="dopos">Зберегти</button>
      <button class="altbtn" data-act="closesheet">${p?"Пропустити":"Скасувати"}</button>`;
  }
  if(kind==="day"){
    /* Як «Зведення», лише для завершеної зміни й з її хронологією. */
    const s = S.shifts.find(x=>x.id===(ui.ctx||{}).id); if(!s) return "";
    const c = calc(s);
    return `<div class="stats3">
      <div><div class="lab">Картони</div><div class="val num">${nf(c.qty)}</div></div>
      <div><div class="lab">Робота</div><div class="val num">${dur(c.workMs)}</div></div>
      <div><div class="lab">Блок</div><div class="val num ${c.blockMs>0?"":"off"}">${dur(c.blockMs)}</div></div>
    </div>
    ${timelineHtml(s)}`;
  }
  if(kind==="now"){
    /* Знімок, а не живі числа: порахований один раз при відкритті. */
    const c = ui.snap; if(!c) return "";
    return `<div class="stats3">
      <div><div class="lab">Картони</div><div class="val num">${nf(c.qty)}</div></div>
      <div><div class="lab">Робота</div><div class="val num">${dur(c.workMs)}</div></div>
      <div><div class="lab">Блок</div><div class="val num ${c.blockMs>0?"":"off"}">${dur(c.blockMs)}</div></div>
    </div>
    ${deptTable(c, true)}
    ${earnedRow(c.pay)}`;
  }
  if(kind==="confirm"){
    const type = (ui.ctx||{}).type;
    const yes = type==="restore" ? "Відновити" : type==="wipe" ? "Стерти" : "Видалити";
    const f = type==="order" ? findOrder((ui.ctx||{}).id) : null;
    return `${type==="restore"?`<div class="warn">Поточні дані буде замінено</div>`:""}
    ${f?`<div class="ordask"><span>${hhmm(f.c.ts)} · ${f.leg.dept}</span><b class="num">${nf(f.c.qty)}</b></div>`:""}
    <div class="confirm">
      <button class="cancel" data-act="closesheet">Скасувати</button>
      <button class="yes" data-act="doconfirm">${yes}</button>
    </div>`;
  }
  return "";
}

/* ============ події ============ */
document.addEventListener("click", ev => {
  const el = ev.target.closest("[data-act]");
  if(!el) return;
  const a = el.dataset.act, v = el.dataset.v;
  if(a==="scrim" && ev.target!==el) return;

  switch(a){
    case "theme": S.settings.theme=v; save(); applyTheme(); render(); break;
    case "tab": ui.tab=v; ui.openDay=null; render(); window.scrollTo(0,0); break;
    case "pickdept": S.settings.lastDept=v; save(); render(); break;
    case "startshift": startShift(S.settings.lastDept); break;
    case "block": if(isBlocked()) endBlock(); else openSheet("block"); break;
    case "blocknow": startBlock(now()); break;
    case "doreport": saveReport(); break;
    case "repincl": setRepIncl(v==="1"); break;
    case "doblock": {
      const sh = activeShift(); if(!sh) break;
      const floor = blockFloor(sh);
      let ts = timeStart(now(), document.getElementById("fA").value);
      if(ts==null){ toast("Некоректний час"); break; }
      /* Поле показує лише хвилини: те саме «13:40», що й за замовчуванням,
         не має впиратися в секунди. */
      if(ts < floor && floor - ts < 60000) ts = floor;
      if(ts > now()) ts = now();
      if(ts < floor){ toast("Не раніше "+hhmm(floor)); break; }
      startBlock(ts); break;
    }
    case "setdept": switchDept(v); break;
    case "snapshot": { const sh=activeShift(); if(sh){ ui.snap=calc(sh); ui.snap.pay=shiftPay(ui.snap, shiftTiers(sh)); openSheet("now"); } break; }
    case "sheet": openSheet(v); break;
    case "closesheet": case "scrim": closeSheet(); break;

    case "savestart": {
      const sh=activeShift(), ns=timeStart(sh.start, document.getElementById("fA").value);
      if(ns && ns<=now() && now()-ns < 20*3600000){
        sh.start=ns; sh.date=dkey(ns);
        sh.legs[0].start=Math.min(sh.legs[0].start, ns);
        for(const b of sh.blocks) if(b.start<ns) b.start=ns;
        save(); closeSheet(); render();
      } else toast("Некоректний час");
      break;
    }
    case "dofinish": finishShift(document.getElementById("fA").value, document.getElementById("fB").value); break;

    case "padkey": {
      if(v==="⌫") ui.pad = ui.pad.slice(0,-1);
      else if(ui.pad.length<6) ui.pad = (ui.pad+v).replace(/^0+(?=\d)/,"");
      const out = document.getElementById("padout");
      out.textContent = ui.pad ? nf(parseInt(ui.pad,10)) : "0";
      out.classList.toggle("on", !!ui.pad);
      break;
    }
    case "padok": { const n=parseInt(ui.pad||"0",10); closeSheet(); addOrder(n); break; }

    case "openday": ui.openDay = ui.openDay===v ? null : v; render(); break;
    case "dayview": ui.ctx = {id:v}; openSheet("day"); break;
    case "recpos": ui.ctx = {id:v}; openSheet("rec"); break;
    case "plan": openPlan(); break;
    case "pday": {
      const p = ui.plan; if(!p) break;
      if(p.skip && p.skip.d===+v && Date.now()<p.skip.until){ p.skip = null; break; }
      const pl = planState(), d = +v, k = planKey(d);
      if(k in pl.days){ delete pl.days[k]; if(p.sel===d){ p.sel = 0; renderPlanDay(); } }
      else pl.days[k] = null;
      save(); paintPlan(); break;
    }
    case "pdayrm": {
      const p = ui.plan; if(!p) break;
      delete planState().days[planKey(p.sel)]; p.sel = 0;
      save(); renderPlanDay(); paintPlan(); break;
    }
    case "planclear": {                       /* лише дні цього місяця; шаблон і ставка лишаються */
      const p = ui.plan; if(!p) break;
      const pl = planState();
      for(const k of Object.keys(pl.days)) if(k.slice(0,7)===p.ym) delete pl.days[k];
      p.sel = 0; save(); renderPlanDay(); paintPlan(); break;
    }
    case "dopos": {
      const f = findOrderAll((ui.ctx||{}).id); if(!f){ closeSheet(); break; }
      const t = document.getElementById("fPos").value.trim();
      if(!t) delete f.c.pos;                 /* стерв число — позиції прибрано */
      else {
        const n = parseNum(t);
        if(!okPos(n)){ toast("Вкажи ціле число позицій"); break; }
        f.c.pos = n;
      }
      ui.ctx = null; save(); closeSheet(); render(); break;
    }
    case "ask": { const [type,id]=v.split(":"); ui.ctx={type,id}; openSheet("confirm"); break; }
    case "doconfirm": {
      const c = ui.ctx || {};
      if(c.type==="shift") S.shifts = S.shifts.filter(s=>s.id!==c.id);
      else if(c.type==="wipe") S = DEF();
      else if(c.type==="restore") S = normalize(c.data);
      else if(c.type==="order") delOrder(c.id);
      else if(c.type==="report") S.reports = S.reports.filter(r=>r.ym!==c.id);
      ui.ctx=null; ui.openDay=null; save(); applyTheme(); closeSheet(); render();
      if(c.type==="restore") toast("Відновлено "+nShifts(S.shifts.length));
      break;
    }
    case "mon": ui.month=v; render(); break;

    case "doblend": {
      const d=document.getElementById("fDate").value;
      if(!d){ toast("Вкажи дату"); break; }
      S.blends.push({id:uid(), date:d, note:document.getElementById("fNote").value.trim()});
      save(); closeSheet(); render(); break;
    }
    case "delblend": S.blends=S.blends.filter(b=>b.id!==v); save(); render(); break;
    case "dopen": case "doexp": {
      const amt=parseNum(document.getElementById("fAmount").value);
      const d=document.getElementById("fDate").value;
      if(!(amt>0) || !d){ toast("Вкажи суму й дату"); break; }
      (a==="dopen" ? S.penalties : S.expenses)
        .push({id:uid(), date:d, amount:amt, note:document.getElementById("fNote").value.trim()});
      save(); closeSheet(); render(); break;
    }
    case "delpen": S.penalties=S.penalties.filter(p=>p.id!==v); save(); render(); break;
    case "delexp": S.expenses=S.expenses.filter(p=>p.id!==v); save(); render(); break;

    case "ratetype": S.settings.rate=v; save(); render(); break;
    case "export": doExport(); break;
    case "pickfile": pickBackupFile(); break;
  }
});

/* Норма у формі видайності рахується сама — її можна звірити з колонкою
   NORMA у звіті й одразу побачити помилку в наборі. */
document.addEventListener("input", ev => {
  if(ui.sheet==="plan") onPlanInput(ev);
  if(ev.target.id==="fDate") paintRepSpan();
  const el = ev.target.closest("[data-rep]");
  if(el) paintRepNorm(el.dataset.rep);
});
const repField = (dep, k) => document.querySelector(`[data-rep="${dep}"][data-k="${k}"]`);
function paintRepNorm(dep){
  const q = parseNum(repField(dep,"q").value), h = parseHours(repField(dep,"h").value);
  const out = document.getElementById("repn"+dep), ok = q>=0 && h>0;
  out.textContent = ok ? dec(q/h,2) : "—";
  out.style.color = ok ? tone(q/h/normOf(dep)*100) : "";
}
/* Дата «до» допустима від 2 числа (тоді звіт лише за 1-ше) до 1 числа
   наступного місяця (увесь місяць), і не пізніше сьогодні. */
/* Межі дати. Не включно: від 2 числа (звіт лише за 1-ше) до 1 числа
   наступного місяця (увесь місяць). Включно: від 1-го до останнього.
   І так, і так — не пізніше сьогодні. */
function repBounds(ym, incl){
  const today = dkey(now()), top = incl ? lastDay(ym) : addDays(lastDay(ym), 1);
  return {min: ym + (incl ? "-01" : "-02"), max: top<today ? top : today};
}
/* Останній день, який покриває звіт, або null, якщо дата поза межами. */
function repThrough(date, ym, incl){
  const b = repBounds(ym, incl);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || date<b.min || date>b.max) return null;
  return incl ? date : addDays(date, -1);
}
/* Підказка під датою: які саме дні замінить видайність. */
function paintRepSpan(){
  const el = document.getElementById("repSpan"); if(!el) return;
  const ym = ui.month, through = repThrough(document.getElementById("fDate").value, ym, ui.repIncl);
  if(!through){ el.textContent = ""; return; }
  el.textContent = through===lastDay(ym) ? "Видайність за весь місяць"
    : "Видайність за "+repSpan(through)+", з "+dLabel(addDays(through,1))+" — зі змін";
}
/* Перемикач лише змінює зміст тієї самої дати: «31.12» лишається «31.12».
   Якщо вона виходить за нові межі (01.01 «не включно» → «включно»),
   підтягуємо до найближчої допустимої. */
function setRepIncl(incl){
  ui.repIncl = incl;
  document.querySelectorAll(".repseg .segbtn").forEach(b => b.classList.toggle("on", (b.dataset.v==="1")===incl));
  const f = document.getElementById("fDate"), b = repBounds(ui.month, incl);
  f.min = b.min; f.max = b.max;
  if(f.value > b.max) f.value = b.max;
  if(f.value < b.min) f.value = b.min;
  paintRepSpan();
}
function saveReport(){
  const ym = ui.month, through = repThrough(document.getElementById("fDate").value, ym, ui.repIncl);
  if(!through){ toast("Дата — у межах місяця, не пізніше сьогодні"); return; }
  const depts = {};
  for(const dep of DEPTS){
    const qs = repField(dep,"q").value.trim(), hs = repField(dep,"h").value.trim();
    if(!qs && !hs) continue;
    const qty = parseNum(qs), h = parseHours(hs);
    if(!(qty>=0) || !(h>=0) || (qty>0 && !(h>0))){ toast(dep+": потрібні картони й час"); return; }
    if(qty>0 || h>0) depts[dep] = {qty, h};
  }
  if(!Object.keys(depts).length){ toast("Вкажи хоча б один відділ"); return; }
  S.reports = S.reports.filter(r=>r.ym!==ym);
  S.reports.push({ym, through, depts});
  save(); closeSheet(); render();
}

document.addEventListener("change", ev => {
  if(ui.sheet==="plan") onPlanInput(ev);        /* час на деяких телефонах приходить лише через change */
  if(ev.target.id==="fDate") paintRepSpan();   /* деякі телефони шлють для дати лише change */
  const el = ev.target.closest("[data-rate]");
  if(!el) return;
  const val = parseFloat(String(el.value).replace(",","."));
  const r = S.rates[el.dataset.rate], f = el.dataset.f, i = +el.dataset.i;
  if(!isFinite(val) || val<=0){
    el.value = f==="norm" ? normFmt(r.norm[i]) : dec(r[f][i],4);
    toast("Потрібне число більше нуля"); return;
  }
  r[f][i] = val;
  if(f==="norm"){                    /* 115% і 130% похідні від базової норми */
    r.norm[1] = +(val*1.15).toFixed(2);
    r.norm[2] = +(val*1.30).toFixed(2);
    save(); render(); return;        /* перемалювати, щоб оновились похідні */
  }
  save();
});

async function doExport(){
  const data = JSON.stringify(S, null, 2);
  const filename = "akkord-"+dkey(now())+".json";
  /* Звичайне завантаження файла — працює в браузері й на телефоні. */
  try{
    const url = URL.createObjectURL(new Blob([data], {type:"application/json"}));
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
    toast(filename);
    return;
  }catch(e){}
  /* Усередині перегляду артефакта claude.ai завантаження блокується — там свій шлях. */
  try{
    const dl = window.claude && window.claude.use ? await window.claude.use("downloads") : null;
    if(dl){ await dl.save({filename, data}); toast("Збережено"); return; }
  }catch(e){}
  toast("Не вдалось зберегти");
}

/* Читаємо копію з файла. Дані не чіпаємо одразу — спершу показуємо,
   що всередині, бо відновлення затирає все, що є зараз. */
function pickBackupFile(){
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = "application/json,.json";
  inp.style.display = "none";
  document.body.appendChild(inp);
  inp.addEventListener("change", ()=>{
    const f = inp.files && inp.files[0];
    inp.remove();
    if(!f) return;
    const rd = new FileReader();
    rd.onerror = ()=> toast("Не вдалось прочитати файл");
    rd.onload = ()=>{
      try{
        const d = JSON.parse(rd.result);
        if(!d || !Array.isArray(d.shifts)) throw new Error("не копія");
        ui.ctx = {type:"restore", data:d, count:d.shifts.length};
        openSheet("confirm");
      }catch(e){ toast("Це не схоже на копію"); }
    };
    rd.readAsText(f);
  });
  inp.click();
}

/* ============ годинники ============
   Оновлюються тільки два числа — час роботи й час блокування. */
function tick(){
  const sh = activeShift();
  if(!sh || ui.tab!=="shift" || ui.sheet) return;
  const c = calc(sh);
  const w = document.getElementById("liveWork"); if(w) w.textContent = dur(c.workMs);
  const b = document.getElementById("liveBlock");
  if(b){ b.textContent = dur(c.blockMs); b.classList.toggle("off", !(c.blockMs>0)); }
}
setInterval(tick, 1000);
setInterval(()=>{ if(activeShift()) save(); }, 30000);
document.addEventListener("visibilitychange", ()=>{ if(!document.hidden && !ui.sheet) render(); });

/* ============ ширина екрана ============
   Якщо в браузері увімкнено «Версія для ПК», сторінка малюється у ~980px
   і на телефоні стискається до нечитабельного. Тоді компенсуємо масштабом. */
let zoomApplied = 1;
function fitViewport(){
  try{
    const de = document.documentElement;
    const sw = window.screen && window.screen.width;
    if(!sw) return;
    const real = de.clientWidth * zoomApplied;   /* ширина без нашого масштабу */
    const r = real / sw;
    const z = r > 1.5 ? Math.round(r*100)/100 : 1;
    if(z !== zoomApplied){
      zoomApplied = z;
      de.style.zoom = z===1 ? "" : z;
    }
  }catch(e){}
}
window.addEventListener("resize", fitViewport);
window.addEventListener("orientationchange", fitViewport);

fitViewport();
applyTheme();
render();
