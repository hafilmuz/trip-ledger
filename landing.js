/* =====================================================================
   Landing page behaviour: EN/ML toggle, journey plan, places, cost,
   countdown, quick name search -> portal.html?q=<name>
   ===================================================================== */
(function () {
  'use strict';

  var LEAVE_AT = new Date('2027-01-28T22:00:00+05:30').getTime();
  var lang = 'en';
  try { lang = localStorage.getItem('tl_lang') === 'ml' ? 'ml' : 'en'; } catch (e) {}

  var t = function (o) { return o[lang] || o.en; };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------------- DATA ---------------- */
  var DAYS = [
    {
      n: '28', d: { en: 'THU', ml: 'വ്യാ' },
      title: { en: 'Departure', ml: 'യാത്ര പുറപ്പെടുന്നു' },
      when: { en: 'January 28 · Thursday', ml: 'ജനുവരി 28 · വ്യാഴം' },
      steps: [
        { t: '10:00 PM', en: 'Leave Kanhangad for Wayanad', ml: 'കാഞ്ഞങ്ങാട്ടുനിന്ന് വയനാട്ടിലേക്ക് പുറപ്പെടുന്നു' }
      ]
    },
    {
      n: '29', d: { en: 'FRI', ml: 'വെ' }, wide: true,
      title: { en: 'Wayanad day', ml: 'വയനാട് ദിനം' },
      when: { en: 'January 29 · Friday', ml: 'ജനുവരി 29 · വെള്ളി' },
      steps: [
        { t: '5:00 AM', en: 'Reach Wayanad (Lakkidi side) · Fajr & fresh up', ml: 'വയനാട്ടിൽ (ലക്കിടി ഭാഗം) എത്തുന്നു · സുബ്ഹി, ഫ്രഷ് ആകൽ', pray: 1 },
        { t: '6:15 AM', en: '<b>Lakkidi View Point & Chain Tree</b>', ml: '<b>Lakkidi View Point & Chain Tree</b>' },
        { t: '8:30 AM', en: '<b>Edakkal Caves</b>', ml: '<b>Edakkal Caves</b>' },
        { t: '11:25 AM', en: '<b>Pookode Lake</b>', ml: '<b>Pookode Lake</b>' },
        { t: '12:30 PM', en: 'Jumu\u2019ah at Kalpetta Town Juma Masjid', ml: 'ജുമുഅ – Kalpetta Town Juma Masjid', pray: 1 },
        { t: '2:25 PM', en: '<b>Banasura Sagar Dam</b> · pontoon boating', ml: '<b>Banasura Sagar Dam</b> · പോണ്ടൂൺ ബോട്ടിങ്' },
        { t: '4:40 PM', en: '<b>900 Kandi Sky Park</b>', ml: '<b>900 Kandi Sky Park</b>' },
        { t: '6:20 PM', en: '<b>Honey Museum</b> & shopping · Maghrib', ml: '<b>Honey Museum</b> & ഷോപ്പിങ് · മഗ്‌രിബ്', pray: 1 },
        { t: '7:30 PM', en: '<b>Maithani Palli</b> ziyarath · Isha', ml: '<b>Maithani Palli</b> സിയാറത്ത് · ഇശാ', pray: 1 },
        { t: '8:55 PM', en: '<b>Varambetta Maqam</b> ziyarath', ml: '<b>Varambetta Maqam</b> സിയാറത്ത്' },
        { t: '10:00 PM', en: 'Dinner done · leave for Ooty', ml: 'അത്താഴശേഷം ഊട്ടിയിലേക്ക് പുറപ്പെടുന്നു' }
      ]
    },
    {
      n: '30', d: { en: 'SAT', ml: 'ശ' }, wide: true,
      title: { en: 'Ooty & Coonoor', ml: 'ഊട്ടി & കൂനൂർ' },
      when: { en: 'January 30 · Saturday', ml: 'ജനുവരി 30 · ശനി' },
      steps: [
        { t: '5:00 AM', en: 'Reach Pollidane Homestay, Ooty · Fajr', ml: 'ഊട്ടിയിലെ താമസസ്ഥലത്ത് എത്തുന്നു · സുബ്ഹി', pray: 1 },
        { t: '7:00 AM', en: '<b>Doddabetta Peak</b> (sunrise views)', ml: '<b>Doddabetta Peak</b>' },
        { t: '8:45 AM', en: '<b>Government Rose Garden</b>', ml: '<b>Government Rose Garden</b>' },
        { t: '9:45 AM', en: '<b>Government Botanical Garden</b>', ml: '<b>Government Botanical Garden</b>' },
        { t: '11:00 AM', en: '<b>Ooty Lake</b> · boating', ml: '<b>Ooty Lake</b> · ബോട്ടിങ്' },
        { t: '12:15 PM', en: '<b>Toy Train</b> · Ooty → Coonoor', ml: '<b>Toy Train</b> · ഊട്ടി → കൂനൂർ' },
        { t: '2:20 PM', en: '<b>Sim\u2019s Park</b>', ml: '<b>Sim\u2019s Park</b>' },
        { t: '3:30 PM', en: '<b>Lamb\u2019s Rock</b> & <b>Lady Canning\u2019s Seat</b>', ml: '<b>Lamb\u2019s Rock</b> & <b>Lady Canning\u2019s Seat</b>' },
        { t: '4:15 PM', en: 'Back to Ooty', ml: 'ഊട്ടിയിലേക്ക് മടക്കയാത്ര' },
        { t: '7:30 PM', en: 'Dinner · night stay', ml: 'രാത്രി ഭക്ഷണം · രാത്രി താമസം' }
      ]
    },
    {
      n: '31', d: { en: 'SUN', ml: 'ഞാ' },
      title: { en: 'Ooty → Kuriyad', ml: 'ഊട്ടി → കുരിയാട്' },
      when: { en: 'January 31 · Sunday', ml: 'ജനുവരി 31 · ഞായർ' },
      steps: [
        { t: '8:00 AM', en: 'Leave the homestay in Ooty', ml: 'ഊട്ടിയിലെ താമസസ്ഥലത്തുനിന്ന് പുറപ്പെടുന്നു' },
        { t: '1:30 PM', en: 'Reach Kuriyad (145 KM)', ml: 'കുരിയാട് എത്തുന്നു (145 KM)' },
        { t: 'Afternoon', ml: 'ഉച്ചയ്ക്കുശേഷം', en: 'Samastha Centenary Conference', mlText: 'സമ്മേളനം' },
        { t: 'Night', ml: 'രാത്രി', en: 'Leave for Kanhangad (204 KM)', mlText: 'കാഞ്ഞങ്ങാട്ടേക്ക് പുറപ്പെടുന്നു (204 KM)' }
      ]
    },
    {
      n: '01', d: { en: 'MON', ml: 'തി' },
      title: { en: 'Back home', ml: 'തിരിച്ചെത്തുന്നു' },
      when: { en: 'February 1 · Monday', ml: 'ഫെബ്രുവരി 1 · തിങ്കൾ' },
      steps: [
        { t: '5–6 AM', en: 'Arrive Kanhangad', ml: 'കാഞ്ഞങ്ങാട് എത്തുന്നു' }
      ],
      km: [
        { en: 'Kanhangad → Wayanad → Ooty: 500 KM', ml: 'കാഞ്ഞങ്ങാട് → വയനാട് → ഊട്ടി: 500 KM' },
        { en: 'Ooty → Kuriyad: 145 KM', ml: 'ഊട്ടി → കുരിയാട്: 145 KM' },
        { en: 'Kuriyad → Kanhangad: 204 KM', ml: 'കുരിയാട് → കാഞ്ഞങ്ങാട്: 204 KM' },
        { en: 'Total ≈ 849 KM', ml: 'ആകെ ≈ 849 KM' }
      ]
    }
  ];

  var PLACES = {
    wayanad: [
      ['Lakkidi View Point & Chain Tree', 0, { en: 'The gateway of Wayanad — misty ghat views and the legendary Chain Tree.', ml: 'വയനാടിന്റെ കവാടം — മഞ്ഞണിഞ്ഞ ചുരക്കാഴ്ചകളും പ്രശസ്തമായ Chain Tree-യും.' }],
      ['Edakkal Caves', '≈ ₹50', { en: 'Ancient rock-shelter caves in Ambalavayal with prehistoric carvings.', ml: 'അമ്പലവയലിലെ ചരിത്രാതീത കൊത്തുപണികളുള്ള പുരാതന ഗുഹകൾ.' }],
      ['Pookode Lake', '₹40', { en: 'A calm natural freshwater lake ringed by forest.', ml: 'കാടിനാൽ ചുറ്റപ്പെട്ട ശാന്തമായ സ്വാഭാവിക ശുദ്ധജല തടാകം.' }],
      ['Kalpetta Town Juma Masjid', 0, { en: 'Jumu\u2019ah prayer at 12:30 PM.', ml: 'ഉച്ചയ്ക്ക് 12:30-ന് ജുമുഅ നമസ്കാരം.' }],
      ['Banasura Sagar Dam', '₹40', { en: 'India\u2019s largest earth dam; pontoon boating on the reservoir.', ml: 'ഇന്ത്യയിലെ ഏറ്റവും വലിയ മൺഅണക്കെട്ട്; പോണ്ടൂൺ ബോട്ടിങ്.' }],
      ['900 Kandi Sky Park', '₹250', { en: 'Forest-top glass bridge and adventure activities.', ml: 'വനത്തിനു മുകളിലെ ഗ്ലാസ് ബ്രിഡ്ജും സാഹസിക വിനോദങ്ങളും.' }],
      ['Honey Museum', '≈ ₹30', { en: 'Vythiri honey museum and evening shopping stop.', ml: 'വൈത്തിരിയിലെ തേൻ മ്യൂസിയവും ഷോപ്പിങ്ങും.' }],
      ['Maithani Palli', 0, { en: 'Ziyarath at Kalpetta · Isha prayer.', ml: 'കൽപ്പറ്റയിൽ സിയാറത്ത് · ഇശാ നമസ്കാരം.' }],
      ['Varambetta Maqam', 0, { en: 'Ziyarath at Varambetta.', ml: 'വരമ്പെട്ടയിൽ സിയാറത്ത്.' }]
    ],
    ooty: [
      ['Doddabetta Peak', '≈ ₹10', { en: 'The highest viewpoint in the Nilgiris (7:00 AM start).', ml: 'നീലഗിരിയിലെ ഏറ്റവും ഉയരമുള്ള വ്യൂ പോയിന്റ്.' }],
      ['Government Rose Garden', '≈ ₹30', { en: 'Terraced garden with thousands of rose varieties.', ml: 'ആയിരക്കണക്കിന് റോസ് ഇനങ്ങളുള്ള ടെറസ് ഉദ്യാനം.' }],
      ['Government Botanical Garden', '≈ ₹100', { en: 'Landscaped gardens, rare trees and lawns — about 1¼ hours.', ml: 'അപൂർവ മരങ്ങളും പുൽത്തകിടികളുമുള്ള ഉദ്യാനം — ഏകദേശം 1¼ മണിക്കൂർ.' }],
      ['Ooty Lake', '≈ ₹20', { en: 'Boating on the lake (about 30 minutes).', ml: 'തടാകത്തിൽ ബോട്ടിങ് (ഏകദേശം 30 മിനിറ്റ്).' }],
      ['Ooty Toy Train', '₹160', { en: 'Nilgiri Mountain Railway, Ooty → Coonoor. Second class, tentative.', ml: 'Nilgiri Mountain Railway, ഊട്ടി → കൂനൂർ. സെക്കൻഡ് ക്ലാസ്, താൽക്കാലികം.' }]
    ],
    coonoor: [
      ['Sim\u2019s Park', '≈ ₹30', { en: 'A botanical park of rare trees and a seasonal flower show.', ml: 'അപൂർവ മരങ്ങളുള്ള ബൊട്ടാണിക്കൽ പാർക്ക്.' }],
      ['Lamb\u2019s Rock', '≈ ₹30', { en: 'Cliff viewpoint over the plains and tea estates.', ml: 'തേയിലത്തോട്ടങ്ങളിലേക്കും സമതലത്തിലേക്കും നോക്കുന്ന പാറക്കെട്ട്.' }],
      ['Lady Canning\u2019s Seat', 0, { en: 'Scenic spot near Lamb\u2019s Rock (parking ≈ ₹20).', ml: 'Lamb\u2019s Rock-ന് സമീപമുള്ള കാഴ്ചാസ്ഥലം (പാർക്കിങ് ≈ ₹20).' }]
    ]
  };

  var TICKETS = [
    [{ en: 'Wayanad entry fees', ml: 'വയനാട് പ്രവേശന ഫീസ്' }, 410],
    [{ en: 'Banasura pontoon boating', ml: 'Banasura പോണ്ടൂൺ ബോട്ടിങ്' }, 130],
    [{ en: 'Doddabetta Peak', ml: 'Doddabetta Peak' }, 10],
    [{ en: 'Botanical Garden', ml: 'Botanical Garden' }, 100],
    [{ en: 'Ooty Lake entry', ml: 'Ooty Lake പ്രവേശനം' }, 20],
    [{ en: 'Ooty Lake boating', ml: 'Ooty Lake ബോട്ടിങ്' }, 115],
    [{ en: 'Rose Garden, Sim\u2019s Park, Lamb\u2019s Rock', ml: 'Rose Garden, Sim\u2019s Park, Lamb\u2019s Rock' }, 90],
    [{ en: 'Toy Train', ml: 'Toy Train' }, 160]
  ];

  var FREE = { en: 'Free', ml: 'സൗജന്യം' };
  var currentTab = 'wayanad';

  /* ---------------- RENDER ---------------- */
  function renderTimeline() {
    var h = '';
    DAYS.forEach(function (d) {
      h += '<article class="day glass rv' + (d.wide ? ' wide' : '') + '">' +
        '<div class="day-top"><div class="day-n"><div><b>' + d.n + '</b><em>' + t(d.d) + '</em></div></div>' +
        '<div><h3>' + t(d.title) + '</h3><div class="when">' + t(d.when) + '</div></div></div>' +
        '<ul class="steps">';
      d.steps.forEach(function (s) {
        var time = (lang === 'ml' && s.ml && s.mlText) ? s.ml : s.t;
        var text = (lang === 'ml') ? (s.mlText || s.ml) : s.en;
        h += '<li' + (s.pray ? ' class="pray"' : '') + '><time>' + time + '</time><span>' + text + '</span></li>';
      });
      h += '</ul>';
      if (d.km) {
        h += '<div class="kmbar">' + d.km.map(function (k) { return '<span>' + t(k) + '</span>'; }).join('') + '</div>';
      }
      h += '</article>';
    });
    $('#timeline').innerHTML = h;
    observe();
  }

  function renderPlaces() {
    var list = PLACES[currentTab];
    var h = '';
    list.forEach(function (p, i) {
      var free = !p[1];
      h += '<article class="place glass">' +
        '<div class="place-top"><span class="num">' + (i + 1) + '</span><h4>' + p[0] + '</h4></div>' +
        '<p>' + t(p[2]) + '</p>' +
        '<span class="fee' + (free ? ' free' : '') + '">' + (free ? t(FREE) : p[1] + ' / ' + (lang === 'ml' ? 'ഒരാൾക്ക്' : 'person')) + '</span>' +
        '</article>';
    });
    $('#places-grid').innerHTML = h;
  }

  function renderTickets() {
    var total = 0, h = '';
    TICKETS.forEach(function (r) {
      total += r[1];
      h += '<div class="row"><span>' + t(r[0]) + '</span><b>₹' + r[1] + '</b></div>';
    });
    h += '<div class="row total"><span>' + (lang === 'ml' ? 'ഏകദേശ ആകെ (ഒരാൾക്ക്)' : 'Estimated total per head') + '</span><b>≈ ₹' + total.toLocaleString('en-IN') + '</b></div>';
    $('#ticketRows').innerHTML = h;
  }

  /* ---------------- LANGUAGE ---------------- */
  function applyStatic() {
    $$('[data-ml]').forEach(function (el) {
      if (!el.hasAttribute('data-en')) el.setAttribute('data-en', el.innerHTML);
      el.innerHTML = lang === 'ml' ? el.getAttribute('data-ml') : el.getAttribute('data-en');
    });
    $$('[data-ml-ph]').forEach(function (el) {
      if (!el.hasAttribute('data-en-ph')) el.setAttribute('data-en-ph', el.getAttribute('placeholder'));
      el.setAttribute('placeholder', lang === 'ml' ? el.getAttribute('data-ml-ph') : el.getAttribute('data-en-ph'));
    });
    document.documentElement.lang = lang;
    $$('[data-set-lang]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-set-lang') === lang); });
  }

  function setLang(l) {
    lang = l;
    try { localStorage.setItem('tl_lang', l); } catch (e) {}
    applyStatic();
    renderTimeline();
    renderPlaces();
    renderTickets();
    tick();
  }

  /* ---------------- COUNTDOWN ---------------- */
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function tick() {
    var diff = LEAVE_AT - Date.now();
    var note = $('#cdNote');
    if (diff <= 0) {
      ['cdD', 'cdH', 'cdM', 'cdS'].forEach(function (id) { $('#' + id).textContent = '00'; });
      note.textContent = lang === 'ml' ? 'യാത്ര തുടങ്ങിക്കഴിഞ്ഞു! 🌿' : 'The journey has begun! 🌿';
      return;
    }
    var s = Math.floor(diff / 1000);
    $('#cdD').textContent = Math.floor(s / 86400);
    $('#cdH').textContent = pad(Math.floor(s % 86400 / 3600));
    $('#cdM').textContent = pad(Math.floor(s % 3600 / 60));
    $('#cdS').textContent = pad(s % 60);
  }

  /* ---------------- REVEAL ---------------- */
  var io = null;
  function observe() {
    var els = $$('.rv:not(.in)');
    if (!('IntersectionObserver' in window)) { els.forEach(function (e) { e.classList.add('in'); }); return; }
    if (!io) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
      }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    }
    els.forEach(function (e) { io.observe(e); });
  }

  /* ---------------- EVENTS ---------------- */
  document.addEventListener('click', function (e) {
    var lb = e.target.closest('[data-set-lang]');
    if (lb) { setLang(lb.getAttribute('data-set-lang')); return; }
    var tb = e.target.closest('[data-tab]');
    if (tb) {
      currentTab = tb.getAttribute('data-tab');
      $$('.tab').forEach(function (x) { x.classList.toggle('on', x === tb); });
      renderPlaces();
    }
  });

  $('#quickSearch').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = $('#qName').value.trim();
    window.location.href = 'portal.html' + (q ? '?q=' + encodeURIComponent(q) : '');
  });

  /* ---------------- INIT ---------------- */
  applyStatic();
  renderTimeline();
  renderPlaces();
  renderTickets();
  observe();
  tick();
  setInterval(tick, 1000);
})();
