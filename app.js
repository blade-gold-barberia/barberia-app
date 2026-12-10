const firebaseConfig = {
  apiKey: "AIzaSyA7VUYf5ijy3EJX_zQMEB7hJywnvUu7Qrw",
  authDomain: "barberia-app-cce2e.firebaseapp.com",
  projectId: "barberia-app-cce2e",
  storageBucket: "barberia-app-cce2e.firebasestorage.app",
  messagingSenderId: "369498800337",
  appId: "1:369498800337:web:5110b632037f6fd35685f0"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// ================= ESTADO Y DATOS INICIALES =================
const ADMIN_EMAIL = "admin@barberia.com";

// Bloques de 40 minutos dentro del horario laboral (09:00-13:00 y 15:00-20:00)
const MORNING_SLOTS = ["09:00", "09:40", "10:20", "11:00", "11:40", "12:20"];
const AFTERNOON_SLOTS = ["15:00", "15:40", "16:20", "17:00", "17:40", "18:20", "19:00", "19:40"];

// Duración estimada por servicio en minutos (para calendario del cliente y cierre automático)
const SERVICE_DURATIONS = {
  "Corte de Pelo": 35,
  "Corte + Barba": 45,
  "Color": 60,
  "Barba Sola": 25
};

// Precios dinámicos de servicios (sincronizados con Firestore)
const SERVICES_META = {
  corte: {
    key: "corte",
    serviceName: "Corte de Pelo",
    defaultPrice: 6000,
    clientPriceId: "client-price-corte",
    adminPriceId: "admin-price-corte"
  },
  barba: {
    key: "barba",
    serviceName: "Corte + Barba",
    defaultPrice: 8000,
    clientPriceId: "client-price-barba",
    adminPriceId: "admin-price-barba"
  },
  color: {
    key: "color",
    serviceName: "Color",
    defaultPrice: 12000,
    clientPriceId: "client-price-color",
    adminPriceId: "admin-price-color"
  },
  barbaSola: {
    key: "barbaSola",
    serviceName: "Barba Sola",
    defaultPrice: 4000,
    clientPriceId: "client-price-barba-sola",
    adminPriceId: "admin-price-barba-sola"
  }
};

let servicePrices = {
  corte: SERVICES_META.corte.defaultPrice,
  barba: SERVICES_META.barba.defaultPrice,
  color: SERVICES_META.color.defaultPrice,
  barbaSola: SERVICES_META.barbaSola.defaultPrice
};

function formatARS(amount) {
  return `$${Number(amount || 0).toLocaleString("es-AR")}`;
}

function getServiceMetaByName(serviceName) {
  return Object.values(SERVICES_META).find(meta => meta.serviceName === serviceName) || null;
}

function getServicePriceByName(serviceName) {
  const meta = getServiceMetaByName(serviceName);
  if (!meta) return 0;
  return Number(servicePrices[meta.key]) || meta.defaultPrice;
}

function applyServicePricesToUI() {
  Object.values(SERVICES_META).forEach(meta => {
    const price = Number(servicePrices[meta.key]) || meta.defaultPrice;

    const clientPriceEl = document.getElementById(meta.clientPriceId);
    if (clientPriceEl) clientPriceEl.textContent = formatARS(price);

    const adminPriceEl = document.getElementById(meta.adminPriceId);
    if (adminPriceEl) adminPriceEl.textContent = formatARS(price);

    const serviceCard = document.querySelector(`.service-showcase-card[data-service="${meta.serviceName}"]`);
    if (serviceCard) {
      serviceCard.dataset.price = String(price);
      if (serviceCard.classList.contains("selected") && draftBooking.service === meta.serviceName) {
        draftBooking.price = price;
      }
    }
  });

  if (draftBooking.service) {
    const updatedPrice = getServicePriceByName(draftBooking.service);
    draftBooking.price = updatedPrice;
    const summaryPriceEl = document.getElementById("booking-summary-price");
    if (summaryPriceEl) summaryPriceEl.textContent = formatARS(updatedPrice);
  }
}

window.editServicePrice = function(serviceKey) {
  const meta = SERVICES_META[serviceKey];
  if (!meta) return;

  const currentPrice = Number(servicePrices[serviceKey]) || meta.defaultPrice;
  const input = prompt(`Nuevo precio para "${meta.serviceName}" (en pesos):`, String(currentPrice));
  if (input === null) return;

  const normalized = Number(String(input).replace(/[^\d]/g, ""));
  if (!Number.isFinite(normalized) || normalized <= 0) {
    alert("Ingresá un precio válido mayor a $0.");
    return;
  }

  db.collection("services").doc("prices").set({
    [serviceKey]: normalized
  }, { merge: true }).catch((error) => {
    console.error("Error al actualizar el precio en Firestore:", error);
    alert("No se pudo guardar el precio en Firestore.");
  });
};

db.collection("services").doc("prices").onSnapshot((doc) => {
  servicePrices = {
    corte: SERVICES_META.corte.defaultPrice,
    barba: SERVICES_META.barba.defaultPrice,
    color: SERVICES_META.color.defaultPrice,
    barbaSola: SERVICES_META.barbaSola.defaultPrice
  };

  if (doc.exists) {
    const data = doc.data() || {};
    Object.values(SERVICES_META).forEach(meta => {
      if (typeof data[meta.key] === "number" && data[meta.key] > 0) {
        servicePrices[meta.key] = data[meta.key];
      }
    });
  }

  applyServicePricesToUI();
});

let currentUser = null;
let bookingsDB = [];
let authInitialized = false;

// Estado temporal de reserva
let draftBooking = {
  service: null,
  price: 0,
  notes: "",
  barber: "Mateo (Master)",
  date: "",
  time: ""
};

// ================= UTILIDADES DE FECHA, TELÉFONO Y CALENDARIO =================
const WEEKDAY_NAMES = {
  0: "Domingo",
  1: "Lunes",
  2: "Martes",
  3: "Miércoles",
  4: "Jueves",
  5: "Viernes",
  6: "Sábado"
};

function getTodayISO() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function getWeekdayFromISO(dateStr) {
  if (!dateStr) return null;
  const parts = dateStr.split("-");
  if (parts.length !== 3) return null;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return Number.isNaN(d.getTime()) ? null : d.getDay();
}

function getBookingDateTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const dParts = dateStr.split("-").map(Number);
  const tParts = timeStr.split(":").map(Number);
  if (dParts.length !== 3 || tParts.length < 2) return null;
  const dt = new Date(dParts[0], dParts[1] - 1, dParts[2], tParts[0], tParts[1], 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

// Considera vigente un turno mientras no haya terminado su duración estimada
function isBookingUpcoming(booking) {
  const start = getBookingDateTime(booking.date, booking.time);
  if (!start) return true;
  const durationMin = SERVICE_DURATIONS[booking.service] || 40;
  const end = new Date(start.getTime() + durationMin * 60000);
  return end.getTime() > Date.now();
}

function formatReadableDate(dateStr) {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  const dayNum = getWeekdayFromISO(dateStr);
  const dayName = dayNum !== null ? `${WEEKDAY_NAMES[dayNum]} ` : "";
  return `${dayName}${parts[2]}/${parts[1]}/${parts[0]}`;
}

function normalizePhoneAR(rawPhone) {
  let digits = String(rawPhone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.startsWith("549")) return digits;
  if (digits.startsWith("54")) return `549${digits.slice(2)}`;
  return `549${digits}`;
}

function getAuthErrorMessage(error) {
  const code = error && error.code ? error.code : "";
  switch (code) {
    case "auth/email-already-in-use":
      return "Este correo ya está registrado. Iniciá sesión.";
    case "auth/invalid-email":
      return "Ingresá un correo electrónico válido.";
    case "auth/weak-password":
      return "La contraseña debe tener al menos 6 caracteres.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Correo o contraseña incorrectos.";
    case "auth/network-request-failed":
      return "Sin conexión a internet. Revisá tu red e intentá de nuevo.";
    default:
      return "No se pudo completar la autenticación. Revisá tus datos.";
  }
}

// Genera enlace directo a Google Calendar (Android / Web)
function buildGoogleCalendarUrl(booking) {
  const start = getBookingDateTime(booking.date, booking.time);
  if (!start) return "#";
  const durationMin = SERVICE_DURATIONS[booking.service] || 40;
  const end = new Date(start.getTime() + durationMin * 60000);

  const toGCalStamp = (d) => {
    const pad = (n) => String(n).padStart(2, "0");
    return (
      `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T` +
      `${pad(d.getHours())}${pad(d.getMinutes())}00`
    );
  };

  const title = encodeURIComponent(`Turno Barbería: ${booking.service} - BLADE & GOLD`);
  const details = encodeURIComponent(
    `Servicio: ${booking.service}\nBarbero: ${booking.barber}\nDetalle: ${booking.notes || "Sin especificaciones"}`
  );
  const location = encodeURIComponent("Av. Libertador Gral. San Martín 1420, San Juan");
  const dates = `${toGCalStamp(start)}/${toGCalStamp(end)}`;

  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${dates}&details=${details}&location=${location}`;
}

// Descarga archivo .ics con doble alarma automática: 24 horas antes y 2 horas antes
window.downloadBookingICS = function(bookingId) {
  const booking = bookingsDB.find(b => b.id === bookingId);
  if (!booking) return;

  const start = getBookingDateTime(booking.date, booking.time);
  if (!start) return;
  const durationMin = SERVICE_DURATIONS[booking.service] || 40;
  const end = new Date(start.getTime() + durationMin * 60000);

  const pad = (n) => String(n).padStart(2, "0");
  const formatLocalICS = (d) => (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T` +
    `${pad(d.getHours())}${pad(d.getMinutes())}00`
  );

  const nowStamp = formatLocalICS(new Date());
  const icsLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//BLADE & GOLD//Barber Studio//ES",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:blade-gold-${booking.id}@barberia.app`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART:${formatLocalICS(start)}`,
    `DTEND:${formatLocalICS(end)}`,
    `SUMMARY:Turno Barberia: ${booking.service}`,
    `DESCRIPTION:Servicio: ${booking.service} | Barbero: ${booking.barber} | Detalle: ${booking.notes || "Sin notas"}`,
    "LOCATION:Av. Libertador Gral. San Martin 1420\\, San Juan",
    "BEGIN:VALARM",
    "TRIGGER:-P1D",
    "ACTION:DISPLAY",
    `DESCRIPTION:Recordatorio: Manana tenes turno de ${booking.service} a las ${booking.time} hs en Blade & Gold`,
    "END:VALARM",
    "BEGIN:VALARM",
    "TRIGGER:-PT2H",
    "ACTION:DISPLAY",
    `DESCRIPTION:Recordatorio: En 2 horas tenes turno de ${booking.service} (${booking.time} hs) en Blade & Gold`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");

  const blob = new Blob([icsLines], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `turno-blade-gold-${booking.date}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

// ================= UTILIDADES DE PANTALLAS =================
function showScreen(screenId) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(screenId).classList.add("active");
  window.scrollTo(0, 0);
}

// ================= 1. LÓGICA DE LOGIN Y REGISTRO (FIREBASE AUTH + FIRESTORE) =================
const formLogin = document.getElementById("form-login");
const formRegister = document.getElementById("form-register");

document.getElementById("to-register").addEventListener("click", () => {
  formLogin.classList.add("hidden");
  formRegister.classList.remove("hidden");
});

document.getElementById("to-login").addEventListener("click", () => {
  formRegister.classList.add("hidden");
  formLogin.classList.remove("hidden");
});

// Registro de nuevo cliente con Firebase Auth + perfil en Firestore
formRegister.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("reg-name").value.trim();
  const phone = document.getElementById("reg-phone").value.trim();
  const email = document.getElementById("reg-email").value.trim().toLowerCase();
  const pass = document.getElementById("reg-pass").value;

  try {
    const cred = await auth.createUserWithEmailAndPassword(email, pass);
    const uid = cred.user.uid;
    const role = email === ADMIN_EMAIL ? "admin" : "client";

    const profile = {
      uid,
      name,
      phone,
      email,
      role
    };

    await db.collection("users").doc(uid).set(profile, { merge: true });
    await cred.user.updateProfile({ displayName: name });

    currentUser = profile;
    if (currentUser.role === "admin") initAdminPanel();
    else initClientHome();
  } catch (error) {
    console.error("Error al registrar usuario:", error);
    alert(getAuthErrorMessage(error));
  }
});

// Inicio de sesión con Firebase Auth
formLogin.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  const pass = document.getElementById("login-pass").value;

  try {
    await auth.signInWithEmailAndPassword(email, pass);
  } catch (error) {
    console.error("Error al iniciar sesión:", error);
    alert(getAuthErrorMessage(error));
  }
});

function logout() {
  auth.signOut().catch((error) => {
    console.error("Error al cerrar sesión:", error);
    currentUser = null;
    showScreen("screen-auth");
  });
}

document.getElementById("btn-logout-client").addEventListener("click", logout);
document.getElementById("btn-logout-admin").addEventListener("click", logout);

// Escucha cambios de sesión en Firebase Authentication
auth.onAuthStateChanged(async (firebaseUser) => {
  if (!firebaseUser) {
    currentUser = null;
    if (authInitialized) {
      showScreen("screen-auth");
    }
    authInitialized = true;
    return;
  }

  const email = (firebaseUser.email || "").toLowerCase();
  let profile = {
    uid: firebaseUser.uid,
    name: firebaseUser.displayName || (email === ADMIN_EMAIL ? "Barbero Admin" : "Cliente"),
    phone: "",
    email,
    role: email === ADMIN_EMAIL ? "admin" : "client"
  };

  try {
    const doc = await db.collection("users").doc(firebaseUser.uid).get();
    if (doc.exists) {
      const data = doc.data() || {};
      profile = {
        ...profile,
        ...data,
        uid: firebaseUser.uid,
        email,
        role: data.role || (email === ADMIN_EMAIL ? "admin" : "client")
      };
    }
  } catch (error) {
    console.error("Error al leer perfil de usuario en Firestore:", error);
  }

  currentUser = profile;
  authInitialized = true;

  if (currentUser.role === "admin") {
    initAdminPanel();
  } else {
    initClientHome();
  }
});

// ================= 2. MENÚ PRINCIPAL (SERVICIOS) =================
function initClientHome() {
  if (!currentUser) return;
  const firstName = (currentUser.name || "Cliente").split(" ")[0];
  document.getElementById("user-display-name").textContent = firstName;
  
  document.querySelectorAll(".service-showcase-card").forEach(c => c.classList.remove("selected"));
  document.getElementById("btn-next-to-booking").classList.add("hidden");
  document.getElementById("cut-details").value = "";
  draftBooking.service = null;
  draftBooking.price = 0;

  applyServicePricesToUI();
  showScreen("screen-services");
}

document.querySelectorAll(".service-showcase-card").forEach(card => {
  card.addEventListener("click", () => {
    document.querySelectorAll(".service-showcase-card").forEach(c => c.classList.remove("selected"));
    card.classList.add("selected");

    const serviceName = card.dataset.service;
    const livePrice = getServicePriceByName(serviceName) || parseInt(card.dataset.price, 10) || 0;

    draftBooking.service = serviceName;
    draftBooking.price = livePrice;

    document.getElementById("btn-next-to-booking").classList.remove("hidden");
  });
});

document.getElementById("btn-next-to-booking").addEventListener("click", () => {
  draftBooking.notes = document.getElementById("cut-details").value.trim();
  const livePrice = getServicePriceByName(draftBooking.service) || draftBooking.price;
  draftBooking.price = livePrice;
  draftBooking.time = "";
  document.getElementById("btn-confirm-booking").disabled = true;
  
  document.getElementById("booking-summary-service").textContent = draftBooking.service;
  document.getElementById("booking-summary-price").textContent = formatARS(livePrice);

  const today = getTodayISO();
  const dateInput = document.getElementById("booking-date");
  dateInput.min = today;
  if (!dateInput.value || dateInput.value < today) dateInput.value = today;
  draftBooking.date = dateInput.value;

  renderTimeSlots();
  if (typeof applyBarbersAvailabilityToUI === "function") {
    applyBarbersAvailabilityToUI();
  }
  showScreen("screen-booking");
});

document.getElementById("btn-go-my-turns").addEventListener("click", () => {
  renderMyTurns();
  showScreen("screen-my-turns");
});

// ================= 3. RESERVA DE TURNOS =================
document.getElementById("btn-back-to-services").addEventListener("click", () => {
  showScreen("screen-services");
});

document.querySelectorAll(".barber-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    if (!isBarberAvailable(chip.dataset.barber)) return;
    document.querySelectorAll(".barber-chip").forEach(c => c.classList.remove("selected"));
    chip.classList.add("selected");
    draftBooking.barber = chip.dataset.barber;
    draftBooking.time = "";
    document.getElementById("btn-confirm-booking").disabled = true;
    renderTimeSlots();
  });
});

document.getElementById("booking-date").addEventListener("change", (e) => {
  const today = getTodayISO();
  if (e.target.value && e.target.value < today) {
    e.target.value = today;
  }
  draftBooking.date = e.target.value;
  draftBooking.time = "";
  document.getElementById("btn-confirm-booking").disabled = true;
  renderTimeSlots();
});

function renderTimeSlots() {
  const morningContainer = document.getElementById("morning-slots");
  const afternoonContainer = document.getElementById("afternoon-slots");
  if (!morningContainer || !afternoonContainer) return;

  morningContainer.innerHTML = "";
  afternoonContainer.innerHTML = "";

  const now = new Date();
  const todayISO = getTodayISO();

  const createSlotButton = (time) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slot-btn";
    btn.textContent = time;

    const slotDateTime = getBookingDateTime(draftBooking.date, time);
    const isPastSlot = slotDateTime ? slotDateTime.getTime() <= now.getTime() : false;

    const isOccupied = bookingsDB.some(b =>
      isBookingUpcoming(b) &&
      b.barber === draftBooking.barber &&
      b.date === draftBooking.date &&
      b.time === time
    );

    if (isOccupied || isPastSlot || (draftBooking.date && draftBooking.date < todayISO)) {
      btn.classList.add("occupied");
      btn.disabled = true;
      btn.title = isOccupied ? "Horario ocupado" : "Horario no disponible";
    } else {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".slot-btn").forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
        draftBooking.time = time;
        document.getElementById("btn-confirm-booking").disabled = false;
      });
    }
    return btn;
  };

  MORNING_SLOTS.forEach(t => morningContainer.appendChild(createSlotButton(t)));
  AFTERNOON_SLOTS.forEach(t => afternoonContainer.appendChild(createSlotButton(t)));
}

document.getElementById("btn-confirm-booking").addEventListener("click", () => {
  if (!currentUser) {
    alert("Tenés que iniciar sesión para reservar un turno.");
    showScreen("screen-auth");
    return;
  }

  const livePrice = getServicePriceByName(draftBooking.service) || draftBooking.price;

  const newBooking = {
    id: Date.now(),
    clientUid: currentUser.uid || "",
    clientName: currentUser.name,
    clientEmail: currentUser.email,
    clientPhone: currentUser.phone || "",
    service: draftBooking.service,
    price: livePrice,
    notes: draftBooking.notes || "Sin especificaciones extra",
    barber: draftBooking.barber,
    date: draftBooking.date,
    time: draftBooking.time
  };

  db.collection("bookings").add(newBooking)
    .then(() => {
      showScreen("screen-my-turns");
    })
    .catch((error) => {
      console.error("Error al guardar el turno:", error);
      alert("No se pudo guardar el turno. Revisá tu conexión.");
    });
});

// ================= 4. MIS TURNOS =================
document.getElementById("btn-back-home").addEventListener("click", initClientHome);

function renderMyTurns() {
  const container = document.getElementById("active-booking-container");
  if (!container || !currentUser) return;

  const myBookings = bookingsDB.filter(
    b => b.clientEmail === currentUser.email || (currentUser.uid && b.clientUid === currentUser.uid)
  );

  if (myBookings.length === 0) {
    container.innerHTML = `
      <div class="card-glass" style="text-align:center; padding: 30px 20px;">
        <i class="ri-calendar-close-line" style="font-size: 38px; color: var(--text-muted);"></i>
        <p style="margin-top:10px; color: var(--text-muted); font-size:14px;">No tenés ningún turno reservado todavía.</p>
        <button onclick="initClientHome()" class="btn-gold mt-16">SACAR UN TURNO</button>
      </div>
    `;
    return;
  }

  // Vigentes primero y luego los ya pasados (más recientes arriba)
  myBookings.sort((a, b) => {
    const aUp = isBookingUpcoming(a) ? 0 : 1;
    const bUp = isBookingUpcoming(b) ? 0 : 1;
    if (aUp !== bUp) return aUp - bUp;
    return `${b.date || ""} ${b.time || ""}`.localeCompare(`${a.date || ""} ${a.time || ""}`);
  });

  container.innerHTML = myBookings.map(b => {
    const upcoming = isBookingUpcoming(b);

    if (!upcoming) {
      return `
        <div class="turn-card turn-card-past">
          <span class="turn-badge turn-badge-past"><i class="ri-check-double-line"></i> TURNO YA PASADO</span>
          <h3>${b.service} — ${formatARS(b.price || 0)}</h3>
          <p class="turn-detail"><i class="ri-user-star-line"></i> Barbero: <strong>${b.barber}</strong></p>
          <p class="turn-detail"><i class="ri-calendar-line"></i> Fecha: <strong>${formatReadableDate(b.date)}</strong> a las <strong>${b.time} hs</strong></p>
          <div class="turn-note"><strong>Detalle:</strong> ${b.notes}</div>
          <div class="turn-past-banner">
            <i class="ri-sparkling-2-fill"></i> Este turno ya cumplió su horario. ¡Gracias por pasar por BLADE & GOLD!
          </div>
        </div>
      `;
    }

    const gcalUrl = buildGoogleCalendarUrl(b);
    return `
      <div class="turn-card">
        <span class="turn-badge"><i class="ri-checkbox-circle-fill"></i> TURNO CONFIRMADO</span>
        <h3>${b.service} — ${formatARS(b.price || 0)}</h3>
        <p class="turn-detail"><i class="ri-user-star-line"></i> Barbero: <strong>${b.barber}</strong></p>
        <p class="turn-detail"><i class="ri-calendar-line"></i> Fecha: <strong>${formatReadableDate(b.date)}</strong> a las <strong>${b.time} hs</strong></p>
        <div class="turn-note"><strong>Detalle:</strong> ${b.notes}</div>

        <div class="reminder-box-client">
          <p class="reminder-box-title"><i class="ri-alarm-line"></i> Guardar turno y activar alertas (24h y 2h antes)</p>
          <div class="reminder-btns-row">
            <a href="${gcalUrl}" target="_blank" class="btn-gcal">
              <i class="ri-google-fill"></i> Google Calendar
            </a>
            <button type="button" class="btn-ics" onclick="downloadBookingICS(${b.id})">
              <i class="ri-calendar-event-fill"></i> Alerta 24h y 2h (.ics)
            </button>
          </div>
          <small class="reminder-hint">Al descargar el archivo .ics, abrilo y tocá <b>Guardar / Agregar</b> en tu calendario.</small>
        </div>

        <button class="btn-cancel" onclick="cancelClientBooking(${b.id})">
          <i class="ri-close-circle-line"></i> CANCELAR TURNO CON TIEMPO
        </button>
      </div>
    `;
  }).join("");
}

db.collection("bookings").onSnapshot((snapshot) => {
  bookingsDB = snapshot.docs.map((doc) => ({
    firestoreId: doc.id,
    ...doc.data()
  }));

  if (typeof renderTimeSlots === "function") {
    renderTimeSlots();
  }
  if (typeof renderMyTurns === "function" && currentUser) {
    renderMyTurns();
  }
  if (typeof renderAdminBookings === "function") {
    renderAdminBookings();
  }
  if (typeof renderAdminHistory === "function") {
    renderAdminHistory();
  }
});

window.cancelClientBooking = function(id) {
  if (confirm("¿Seguro que querés cancelar tu turno? El horario volverá a quedar libre para otro cliente.")) {
    const target = bookingsDB.find(b => b.id === id);
    if (target && target.firestoreId) {
      db.collection("bookings").doc(target.firestoreId).delete()
        .catch((error) => {
          console.error("Error al cancelar el turno:", error);
          alert("No se pudo cancelar el turno en la nube.");
        });
    } else {
      bookingsDB = bookingsDB.filter(b => b.id !== id);
      if (typeof renderMyTurns === "function") renderMyTurns();
    }
  }
};

// ================= 5. PANEL ADMINISTRADOR (BARBERO) =================
function initAdminPanel() {
  applyServicePricesToUI();
  renderAdminBookings();
  renderAdminHistory();
  showScreen("screen-admin");
}

document.getElementById("admin-filter-barber").addEventListener("change", renderAdminBookings);
document.getElementById("admin-filter-day").addEventListener("change", renderAdminBookings);

const historyDaySelect = document.getElementById("history-filter-day");
if (historyDaySelect) {
  historyDaySelect.addEventListener("change", renderAdminHistory);
}

function renderAdminBookings() {
  const daySelect = document.getElementById("admin-filter-day");
  const barberFilter = document.getElementById("admin-filter-barber").value;
  const listContainer = document.getElementById("admin-bookings-list");

  if (!daySelect || !listContainer) return;

  const selectedDay = daySelect.value;

  const filtered = bookingsDB.filter(b => {
    if (!isBookingUpcoming(b)) return false;
    const matchesBarber = barberFilter === "ALL" || b.barber === barberFilter;
    const bookingDay = getWeekdayFromISO(b.date);
    const matchesDay = selectedDay === "ALL" || String(bookingDay) === selectedDay;

    return matchesBarber && matchesDay;
  });

  filtered.sort((a, b) => `${a.date || ""} ${a.time || ""}`.localeCompare(`${b.date || ""} ${b.time || ""}`));

  document.getElementById("stat-total-turns").textContent = filtered.length;
  const totalMoney = filtered.reduce((acc, item) => acc + (Number(item.price) || 0), 0);
  document.getElementById("stat-total-money").textContent = formatARS(totalMoney);

  if (filtered.length === 0) {
    const dayLabel = selectedDay === "ALL" ? "" : ` los ${WEEKDAY_NAMES[Number(selectedDay)]}s`;
    listContainer.innerHTML = `<p style="text-align:center; color:var(--text-muted); margin-top:20px;">No hay turnos vigentes${dayLabel}.</p>`;
    return;
  }

  listContainer.innerHTML = filtered.map(b => {
    const dayNum = getWeekdayFromISO(b.date);
    const dayText = dayNum !== null ? `${WEEKDAY_NAMES[dayNum]} ` : "";
    const phone = normalizePhoneAR(b.clientPhone);

    return `
      <div class="admin-item">
        <div class="admin-item-header">
          <span class="admin-time">${dayText}${b.date} • ${b.time} hs</span>
          <strong style="color:var(--text-main);">${formatARS(b.price || 0)}</strong>
        </div>
        <p style="font-size:15px; font-weight:700;">${b.clientName}</p>
        <p style="font-size:12px; color:var(--text-muted);">${b.service} • Con <b>${b.barber}</b></p>
        <p style="font-size:12px; color:#ccc; margin-top:4px;"><i>"${b.notes}"</i></p>
        
        <div class="admin-actions">
          <a href="https://wa.me/${phone}?text=${encodeURIComponent(`Hola ${b.clientName}, te escribimos desde BLADE & GOLD por tu turno de ${b.service} el ${formatReadableDate(b.date)} a las ${b.time} hs.`)}" 
             target="_blank" class="btn-small-wa">
            <i class="ri-whatsapp-line"></i> WhatsApp (${b.clientPhone || "Sin tel"})
          </a>
          <button class="btn-small-del" onclick="adminDeleteBooking(${b.id})" title="Cancelar o Finalizar">
            <i class="ri-delete-bin-line"></i>
          </button>
        </div>
      </div>
    `;
  }).join("");
}

function renderAdminHistory() {
  const listContainer = document.getElementById("admin-history-list");
  const badgeEl = document.getElementById("history-count-badge");
  const daySelect = document.getElementById("history-filter-day");
  if (!listContainer || !daySelect) return;

  const selectedDay = daySelect.value;

  // Solo turnos cuyo horario ya terminó (de lunes a sábado)
  const pastBookings = bookingsDB.filter(b => {
    if (isBookingUpcoming(b)) return false;
    const dayNum = getWeekdayFromISO(b.date);
    if (dayNum === null || dayNum < 1 || dayNum > 6) return false;
    return selectedDay === "ALL" || String(dayNum) === selectedDay;
  });

  // Más recientes arriba
  pastBookings.sort((a, b) => `${b.date || ""} ${b.time || ""}`.localeCompare(`${a.date || ""} ${a.time || ""}`));

  const totalPastAllDays = bookingsDB.filter(b => {
    if (isBookingUpcoming(b)) return false;
    const dayNum = getWeekdayFromISO(b.date);
    return dayNum !== null && dayNum >= 1 && dayNum <= 6;
  }).length;

  if (badgeEl) {
    badgeEl.textContent = String(totalPastAllDays);
  }

  if (pastBookings.length === 0) {
    const dayLabel = selectedDay === "ALL" ? "" : ` los ${WEEKDAY_NAMES[Number(selectedDay)]}s`;
    listContainer.innerHTML = `<p style="text-align:center; color:var(--text-muted); font-size:13px; padding:12px 0;">No hay turnos pasados registrados${dayLabel}.</p>`;
    return;
  }

  listContainer.innerHTML = pastBookings.map(b => {
    const phone = normalizePhoneAR(b.clientPhone);
    const phoneDisplay = b.clientPhone || "Sin teléfono";
    const waLink = phone
      ? `<a href="https://wa.me/${phone}?text=${encodeURIComponent(`Hola ${b.clientName}, te escribimos desde BLADE & GOLD respecto a tu turno del ${formatReadableDate(b.date)} a las ${b.time} hs.`)}" target="_blank" class="btn-small-wa"><i class="ri-whatsapp-line"></i> ${phoneDisplay}</a>`
      : `<span style="font-size:12px; color:var(--text-muted);">${phoneDisplay}</span>`;

    return `
      <div class="admin-item history-item">
        <div class="admin-item-header">
          <span class="admin-time">${formatReadableDate(b.date)} • ${b.time} hs</span>
          <strong style="color:var(--text-main);">${formatARS(b.price || 0)}</strong>
        </div>
        <p style="font-size:14px; font-weight:700;">${b.clientName}</p>
        <p style="font-size:12px; color:var(--text-muted);">${b.service} • Con <b>${b.barber}</b></p>
        <p style="font-size:12px; color:#b8b8c2; margin-top:4px;"><i class="ri-phone-line"></i> Tel: <strong>${phoneDisplay}</strong></p>
        <div class="admin-actions">
          ${waLink}
          <button class="btn-small-del" onclick="adminDeleteBooking(${b.id})" title="Borrar registro">
            <i class="ri-delete-bin-line"></i>
          </button>
        </div>
      </div>
    `;
  }).join("");
}

window.adminDeleteBooking = function(id) {
  if (confirm("¿Eliminar este turno de la agenda?")) {
    const target = bookingsDB.find(b => b.id === id);
    if (target && target.firestoreId) {
      db.collection("bookings").doc(target.firestoreId).delete()
        .catch((error) => {
          console.error("Error al eliminar el turno:", error);
          alert("No se pudo eliminar el turno en la nube.");
        });
    } else {
      bookingsDB = bookingsDB.filter(b => b.id !== id);
      if (typeof renderAdminBookings === "function") renderAdminBookings();
      if (typeof renderAdminHistory === "function") renderAdminHistory();
    }
  }
};

// ================= DISPONIBILIDAD DE BARBEROS (FIRESTORE) =================
const BARBERS_CONFIG = [
  { id: "mateo", name: "Mateo (Master)", shortName: "Mateo", initial: "M" },
  { id: "lucas", name: "Lucas (Fade Pro)", shortName: "Lucas", initial: "L" },
  { id: "thiago", name: "Thiago (Barba)", shortName: "Thiago", initial: "T" }
];

let barbersAvailability = {
  mateo: true,
  lucas: true,
  thiago: true
};

function getBarberIdByName(name) {
  const found = BARBERS_CONFIG.find(b => b.name === name);
  return found ? found.id : null;
}

function isBarberAvailable(name) {
  const id = getBarberIdByName(name);
  if (!id) return true;
  return barbersAvailability[id] !== false;
}

function applyBarbersAvailabilityToUI() {
  const chips = document.querySelectorAll("#barbers-list .barber-chip");
  let firstAvailableBarber = null;

  chips.forEach(chip => {
    const barberName = chip.dataset.barber;
    const available = isBarberAvailable(barberName);
    let badge = chip.querySelector(".barber-status-tag");

    if (!badge) {
      badge = document.createElement("small");
      badge.className = "barber-status-tag";
      chip.appendChild(badge);
    }

    if (available) {
      chip.classList.remove("unavailable");
      badge.classList.remove("unavailable");
      badge.classList.add("available");
      badge.textContent = "Disponible";
      if (!firstAvailableBarber) firstAvailableBarber = barberName;
    } else {
      chip.classList.remove("selected");
      chip.classList.add("unavailable");
      badge.classList.remove("available");
      badge.classList.add("unavailable");
      badge.textContent = "No disponible";
    }
  });

  if (!isBarberAvailable(draftBooking.barber)) {
    draftBooking.barber = firstAvailableBarber || "";
    draftBooking.time = "";
    const confirmBtn = document.getElementById("btn-confirm-booking");
    if (confirmBtn) confirmBtn.disabled = true;

    chips.forEach(chip => {
      chip.classList.toggle("selected", chip.dataset.barber === draftBooking.barber);
    });
  }

  if (typeof renderTimeSlots === "function") {
    renderTimeSlots();
  }
  if (typeof renderAdminBarbersAvailability === "function") {
    renderAdminBarbersAvailability();
  }
}

function renderAdminBarbersAvailability() {
  const container = document.getElementById("admin-barbers-availability");
  if (!container) return;

  container.innerHTML = BARBERS_CONFIG.map(b => {
    const available = barbersAvailability[b.id] !== false;
    return `
      <div class="admin-item availability-card">
        <div>
          <p style="font-size:14px; font-weight:700;">${b.name}</p>
          <small class="availability-status-text ${available ? "available" : "unavailable"}">
            ${available ? "Disponible hoy" : "Barbero no disponible"}
          </small>
        </div>
        <button
          type="button"
          onclick="toggleBarberAvailability('${b.id}')"
          class="btn-availability ${available ? "to-unavailable" : "to-available"}">
          ${available ? "Marcar no disponible" : "Marcar disponible"}
        </button>
      </div>
    `;
  }).join("");
}

window.toggleBarberAvailability = function(barberId) {
  const currentState = barbersAvailability[barberId] !== false;
  const nextState = !currentState;

  db.collection("barbers").doc(barberId).set({
    available: nextState
  }, { merge: true }).catch((error) => {
    console.error("Error al actualizar disponibilidad del barbero:", error);
    alert("No se pudo actualizar la disponibilidad en Firestore.");
  });
};

db.collection("barbers").onSnapshot((snapshot) => {
  BARBERS_CONFIG.forEach(b => {
    barbersAvailability[b.id] = true;
  });

  snapshot.forEach((doc) => {
    const data = doc.data();
    if (typeof data.available === "boolean") {
      barbersAvailability[doc.id] = data.available;
    }
  });

  applyBarbersAvailabilityToUI();
});

// Refresco automático cada 60 segundos para actualizar turnos vencidos en vivo
setInterval(() => {
  if (typeof renderTimeSlots === "function") {
    renderTimeSlots();
  }
  if (typeof renderMyTurns === "function" && currentUser) {
    renderMyTurns();
  }
  if (typeof renderAdminBookings === "function") {
    renderAdminBookings();
  }
  if (typeof renderAdminHistory === "function") {
    renderAdminHistory();
  }
}, 60000);