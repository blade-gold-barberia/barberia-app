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

// Correo del administrador / barbero principal
const ADMIN_EMAIL = "admin@barberia.com";
const SHOP_WHATSAPP_PHONE = "5492646226246";
const SHOP_ADDRESS = "Av. Ignacio de la Roza Oeste 1240, San Juan, Argentina";

// Catálogo base de servicios
const SERVICES = {
  "Corte de Pelo": { price: 8500, duration: 40 },
  "Corte + Barba": { price: 12000, duration: 60 },
  "Color": { price: 16500, duration: 75 },
  "Barba": { price: 6000, duration: 30 }
};

// Barberos base
const DEFAULT_BARBERS = [
  { id: "mateo", name: "Mateo", role: "Master Barber • Fade & Clásicos", active: true },
  { id: "thiago", name: "Thiago", role: "Especialista en Barba y Navaja", active: true },
  { id: "Lucas", name: "Lucas", role: "Colorimetría y Estilo Urbano", active: true }
];

const TIME_SLOTS = [
  "09:00", "09:30", "10:00", "10:30", "11:00",
  "11:30", "12:00", "12:30", "13:00", "13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30", "17:00", "17:30", "18:00", "18:30",
  "19:00", "19:30", "20:00", "20:30", "21:00", "21:30", "22:00"
];

const WEEKDAYS_MON_TO_SAT = [
  { index: 1, label: "Lunes" },
  { index: 2, label: "Martes" },
  { index: 3, label: "Miércoles" },
  { index: 4, label: "Jueves" },
  { index: 5, label: "Viernes" },
  { index: 6, label: "Sábado" }
];

// Estado global en memoria sincronizado con Firestore
let currentUser = null;
let currentUserProfile = null;
let bookingsDB = [];
let barbersDB = DEFAULT_BARBERS.map(b => ({ ...b }));
let adminFilter = "ALL";
let selectedHistoryWeekday = 1;
let isHistoryOpen = false;
let previousView = "services-view";

let unsubscribeBookings = null;
let unsubscribeServices = null;
let unsubscribeBarbers = null;

let calendarViewYear = new Date().getFullYear();
let calendarViewMonth = new Date().getMonth();

let draftBooking = {
  service: null,
  price: 0,
  duration: 0,
  barber: null,
  date: null,
  time: null
};

// Helpers de formato y fechas
function formatMoney(amount) {
  return "$" + Number(amount || 0).toLocaleString("es-AR");
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 2600);
}

function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatReadableDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString("es-AR", {
    weekday: "short",
    day: "numeric",
    month: "short"
  });
}

function getWeekdayIndexFromISO(isoDate) {
  if (!isoDate) return -1;
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}

function getBookingStartDate(booking) {
  if (!booking?.date || !booking?.time) return null;
  const [y, m, d] = booking.date.split("-").map(Number);
  const [hh, mm] = booking.time.split(":").map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0);
}

function isBookingPast(booking) {
  const start = getBookingStartDate(booking);
  if (!start || Number.isNaN(start.getTime())) return false;
  const durationMs = Number(booking.duration || 30) * 60 * 1000;
  return Date.now() >= start.getTime() + durationMs;
}

function isBookingUpcoming(booking) {
  return !isBookingPast(booking);
}

function isSlotTimePassed(isoDate, timeStr) {
  if (!isoDate || isoDate !== getTodayISO()) return false;
  const now = new Date();
  const [hh, mm] = timeStr.split(":").map(Number);
  const slotMinutes = hh * 60 + mm;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return slotMinutes <= nowMinutes;
}

function buildGoogleCalendarUrl(booking) {
  const start = getBookingStartDate(booking);
  if (!start || Number.isNaN(start.getTime())) return "#";
  const durationMs = Number(booking.duration || 40) * 60 * 1000;
  const end = new Date(start.getTime() + durationMs);

  const pad = n => String(n).padStart(2, "0");
  const toGCalString = dt =>
    `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `Turno Barbería: ${booking.service} con ${booking.barber}`,
    dates: `${toGCalString(start)}/${toGCalString(end)}`,
    details: `Servicio: ${booking.service} (${booking.duration} min) - Barbero: ${booking.barber}`,
    location: SHOP_ADDRESS
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function buildWhatsAppReminderUrl(booking) {
  const cleanPhone = String(booking.clientPhone || SHOP_WHATSAPP_PHONE).replace(/\D/g, "");
  const dateLabel = formatReadableDate(booking.date);
  const text = `Hola ${booking.clientName || ""}! Te recordamos tu turno en BLADE & GOLD: ${booking.service} con ${booking.barber} el ${dateLabel} a las ${booking.time} hs. Dirección: ${SHOP_ADDRESS}.`;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
}

// Navegación entre vistas
function showView(viewId) {
  const currentActive = document.querySelector(".view.active");
  if (currentActive && currentActive.id !== viewId && currentActive.id !== "auth-view") {
    previousView = currentActive.id;
  }

  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  const target = document.getElementById(viewId);
  if (target) target.classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function isAdminUser(user) {
  return Boolean(user && user.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

// Sincronización con Firestore
function startRealtimeListeners(user) {
  stopRealtimeListeners();

  unsubscribeServices = db.collection("services").onSnapshot(
    snapshot => {
      snapshot.forEach(doc => {
        const data = doc.data();
        const serviceName = data.name || doc.id;
        if (SERVICES[serviceName] && typeof data.price === "number") {
          SERVICES[serviceName].price = data.price;
        }
      });
      renderServicePricesUI();
      if (draftBooking.service && SERVICES[draftBooking.service]) {
        draftBooking.price = SERVICES[draftBooking.service].price;
        document.getElementById("summary-service-price").textContent = formatMoney(draftBooking.price);
        updateSelectionPreview();
      }
      renderAdminBookings();
    },
    err => console.error("Error escuchando servicios:", err)
  );

  unsubscribeBarbers = db.collection("barbers").onSnapshot(
    snapshot => {
      if (!snapshot.empty) {
        const mapById = new Map();
        DEFAULT_BARBERS.forEach(b => mapById.set(b.id, { ...b }));
        snapshot.forEach(doc => {
          const data = doc.data();
          const id = doc.id || (data.name ? data.name.toLowerCase() : "");
          if (mapById.has(id)) {
            mapById.set(id, {
              ...mapById.get(id),
              active: data.active !== false
            });
          }
        });
        barbersDB = Array.from(mapById.values());
      } else {
        barbersDB = DEFAULT_BARBERS.map(b => ({ ...b }));
      }

      if (draftBooking.barber) {
        const selectedBarberObj = barbersDB.find(b => b.name === draftBooking.barber);
        if (selectedBarberObj && selectedBarberObj.active === false) {
          draftBooking.barber = null;
          draftBooking.time = null;
          updateSelectionPreview();
        }
      }

      if (document.getElementById("booking-view").classList.contains("active")) {
        renderBarbers();
        renderTimeSlots();
      }
      if (isAdminUser(user)) {
        renderAdminBarbersAvailability();
      }
    },
    err => console.error("Error escuchando barberos:", err)
  );

  unsubscribeBookings = db.collection("bookings").onSnapshot(
    snapshot => {
      bookingsDB = snapshot.docs.map(doc => ({
        ...doc.data(),
        docId: doc.id,
        id: doc.id
      }));

      bookingsDB.sort((a, b) => {
        const da = `${a.date || ""} ${a.time || ""}`;
        const dbStr = `${b.date || ""} ${b.time || ""}`;
        return da.localeCompare(dbStr);
      });

      updateClientBadgeCount();

      if (isAdminUser(user)) {
        renderAdminBookings();
      } else {
        renderClientBookings();
        if (document.getElementById("booking-view").classList.contains("active")) {
          renderTimeSlots();
        }
      }
    },
    err => console.error("Error escuchando turnos:", err)
  );
}

function stopRealtimeListeners() {
  if (unsubscribeBookings) {
    unsubscribeBookings();
    unsubscribeBookings = null;
  }
  if (unsubscribeServices) {
    unsubscribeServices();
    unsubscribeServices = null;
  }
  if (unsubscribeBarbers) {
    unsubscribeBarbers();
    unsubscribeBarbers = null;
  }
}

// Auth UI y eventos
function setupAuthUI() {
  const tabLogin = document.getElementById("tab-login");
  const tabRegister = document.getElementById("tab-register");
  const loginForm = document.getElementById("login-form");
  const registerForm = document.getElementById("register-form");

  tabLogin.addEventListener("click", () => {
    tabLogin.classList.add("active");
    tabRegister.classList.remove("active");
    tabLogin.setAttribute("aria-selected", "true");
    tabRegister.setAttribute("aria-selected", "false");
    loginForm.classList.add("active");
    registerForm.classList.remove("active");
  });

  tabRegister.addEventListener("click", () => {
    tabRegister.classList.add("active");
    tabLogin.classList.remove("active");
    tabRegister.setAttribute("aria-selected", "true");
    tabLogin.setAttribute("aria-selected", "false");
    registerForm.classList.add("active");
    loginForm.classList.remove("active");
  });

  loginForm.addEventListener("submit", async e => {
    e.preventDefault();
    const email = document.getElementById("login-email").value.trim().toLowerCase();
    const password = document.getElementById("login-password").value;

    if (!email || !password) {
      showToast("Completá tu correo y contraseña.");
      return;
    }

    try {
      await auth.signInWithEmailAndPassword(email, password);
      showToast("Sesión iniciada.");
    } catch (err) {
      console.error(err);
      showToast("Correo o contraseña incorrectos.");
    }
  });

  registerForm.addEventListener("submit", async e => {
    e.preventDefault();
    const name = document.getElementById("reg-name").value.trim();
    const phone = document.getElementById("reg-phone").value.trim();
    const email = document.getElementById("reg-email").value.trim().toLowerCase();
    const password = document.getElementById("reg-password").value;

    if (!name || !phone || !email || password.length < 6) {
      showToast("Completá todos los campos (clave mín. 6 caracteres).");
      return;
    }

    try {
      const cred = await auth.createUserWithEmailAndPassword(email, password);
      const profileData = {
        name,
        phone,
        email,
        role: "client",
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      };

      await db.collection("users").doc(cred.user.uid).set(profileData, { merge: true });
      currentUserProfile = profileData;
      showToast(`¡Bienvenido, ${name}!`);
    } catch (err) {
      console.error(err);
      if (err.code === "auth/email-already-in-use") {
        showToast("Ese correo ya está registrado. Iniciá sesión.");
      } else {
        showToast("No se pudo crear la cuenta. Revisá los datos.");
      }
    }
  });

  const logoutHandler = async () => {
    try {
      await auth.signOut();
      showToast("Sesión cerrada.");
    } catch (err) {
      console.error(err);
      showToast("Error al cerrar sesión.");
    }
  };

  document.getElementById("btn-logout-client").addEventListener("click", logoutHandler);
  document.getElementById("btn-logout-client-2").addEventListener("click", logoutHandler);
  document.getElementById("btn-logout-admin").addEventListener("click", logoutHandler);
}

// Precios y servicios
function renderServicePricesUI() {
  document.querySelectorAll("[data-price-for]").forEach(el => {
    const serviceName = el.getAttribute("data-price-for");
    if (SERVICES[serviceName]) {
      el.textContent = formatMoney(SERVICES[serviceName].price);
    }
  });

  document.querySelectorAll("[data-service-price]").forEach(input => {
    const serviceName = input.getAttribute("data-service-price");
    if (SERVICES[serviceName] && document.activeElement !== input) {
      input.value = SERVICES[serviceName].price;
    }
  });
}

function setupServicesUI() {
  renderServicePricesUI();

  document.querySelectorAll(".btn-select-service").forEach(btn => {
    btn.addEventListener("click", () => {
      const serviceName = btn.getAttribute("data-service");
      const info = SERVICES[serviceName];
      if (!info) return;

      const now = new Date();
      calendarViewYear = now.getFullYear();
      calendarViewMonth = now.getMonth();

      draftBooking = {
        service: serviceName,
        price: info.price,
        duration: info.duration,
        barber: null,
        date: getTodayISO(),
        time: null
      };

      document.getElementById("summary-service-name").textContent = serviceName;
      document.getElementById("summary-service-duration").textContent = `${info.duration} min`;
      document.getElementById("summary-service-price").textContent = formatMoney(info.price);

      renderBarbers();
      renderCalendar();
      renderTimeSlots();
      updateSelectionPreview();
      showView("booking-view");
    });
  });

  document.getElementById("btn-back-services").addEventListener("click", () => {
    showView("services-view");
  });

  document.getElementById("btn-my-bookings").addEventListener("click", () => {
    renderClientBookings();
    showView("my-bookings-view");
  });

  document.getElementById("btn-my-bookings-2").addEventListener("click", () => {
    renderClientBookings();
    showView("my-bookings-view");
  });

  document.getElementById("btn-back-from-my").addEventListener("click", () => {
    showView(previousView || "services-view");
  });
}

// Reserva: barbero, calendario mensual y horario
function renderBarbers() {
  const container = document.getElementById("barbers-list");
  container.innerHTML = "";

  barbersDB.forEach(barber => {
    const isAvailable = barber.active !== false;
    const isSelected = draftBooking.barber === barber.name && isAvailable;
    const initials = barber.name.slice(0, 2).toUpperCase();

    const btn = document.createElement("button");
    btn.type = "button";
    btn.disabled = !isAvailable;
    btn.className = `barber-card${isSelected ? " selected" : ""}${!isAvailable ? " unavailable" : ""}`;
    btn.innerHTML = `
      <div class="barber-avatar">${initials}</div>
      <div>
        <span class="barber-name">${barber.name}</span>
        <span class="barber-role">${barber.role}</span>
        ${!isAvailable ? `<span class="barber-status-pill">No disponible hoy</span>` : ""}
      </div>
    `;

    btn.addEventListener("click", () => {
      if (!isAvailable) {
        showToast(`${barber.name} no está disponible en este momento.`);
        return;
      }
      draftBooking.barber = barber.name;
      draftBooking.time = null;
      renderBarbers();
      renderTimeSlots();
      updateSelectionPreview();
    });

    container.appendChild(btn);
  });
}

function renderCalendar() {
  const container = document.getElementById("calendar-widget");
  if (!container) return;

  const monthNames = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
  ];
  const weekdayHeaders = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

  const now = new Date();
  const todayZero = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const isCurrentMonth =
    calendarViewYear === now.getFullYear() &&
    calendarViewMonth === now.getMonth();

  const firstDayOfMonth = new Date(calendarViewYear, calendarViewMonth, 1);
  const startOffset = (firstDayOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(calendarViewYear, calendarViewMonth + 1, 0).getDate();

  let html = `
    <div class="calendar-header">
      <button
        type="button"
        class="calendar-nav-btn"
        id="cal-prev-month"
        ${isCurrentMonth ? "disabled" : ""}
        aria-label="Mes anterior"
      >&lt;</button>
      <span class="calendar-month-title">${monthNames[calendarViewMonth]} ${calendarViewYear}</span>
      <button
        type="button"
        class="calendar-nav-btn"
        id="cal-next-month"
        aria-label="Mes siguiente"
      >&gt;</button>
    </div>
    <div class="calendar-weekdays">
      ${weekdayHeaders.map(w => `<span class="calendar-weekday">${w}</span>`).join("")}
    </div>
    <div class="calendar-days-grid">
  `;

  for (let i = 0; i < startOffset; i++) {
    html += `<div class="calendar-day-cell empty"></div>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const cellDate = new Date(calendarViewYear, calendarViewMonth, day);
    const iso = `${calendarViewYear}-${String(calendarViewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const isPastDay = cellDate < todayZero;
    const isToday = cellDate.getTime() === todayZero.getTime();
    const isSelected = draftBooking.date === iso;

    html += `
      <button
        type="button"
        class="calendar-day-cell${isToday ? " today" : ""}${isSelected ? " selected" : ""}"
        data-iso="${iso}"
        ${isPastDay ? "disabled" : ""}
      >
        <span>${day}</span>
      </button>
    `;
  }

  html += `</div>`;
  container.innerHTML = html;

  const prevBtn = document.getElementById("cal-prev-month");
  const nextBtn = document.getElementById("cal-next-month");

  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      if (isCurrentMonth) return;
      calendarViewMonth--;
      if (calendarViewMonth < 0) {
        calendarViewMonth = 11;
        calendarViewYear--;
      }
      renderCalendar();
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      calendarViewMonth++;
      if (calendarViewMonth > 11) {
        calendarViewMonth = 0;
        calendarViewYear++;
      }
      renderCalendar();
    });
  }

  container.querySelectorAll(".calendar-day-cell[data-iso]").forEach(btn => {
    btn.addEventListener("click", () => {
      draftBooking.date = btn.getAttribute("data-iso");
      draftBooking.time = null;
      renderCalendar();
      renderTimeSlots();
      updateSelectionPreview();
    });
  });
}

function renderTimeSlots() {
  const container = document.getElementById("slots-grid");
  container.innerHTML = "";

  const selectedBarberObj = barbersDB.find(b => b.name === draftBooking.barber);
  if (!draftBooking.barber || (selectedBarberObj && selectedBarberObj.active === false)) {
    container.innerHTML = `<p class="section-desc">Primero elegí un barbero disponible para ver sus horarios.</p>`;
    return;
  }

  TIME_SLOTS.forEach(time => {
    const passed = isSlotTimePassed(draftBooking.date, time);
    const isOccupied = bookingsDB.some(b =>
      isBookingUpcoming(b) &&
      b.service === draftBooking.service &&
      b.barber === draftBooking.barber &&
      b.date === draftBooking.date &&
      b.time === time
    );

    const disabled = passed || isOccupied;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `slot-btn${draftBooking.time === time && !disabled ? " selected" : ""}`;
    btn.disabled = disabled;
    btn.innerHTML = passed
      ? `<span>${time}</span><span class="slot-sub">Pasado</span>`
      : isOccupied
      ? `<span>${time}</span><span class="slot-sub">Ocupado</span>`
      : `<span>${time}</span>`;

    btn.addEventListener("click", () => {
      if (isSlotTimePassed(draftBooking.date, time)) {
        showToast("Ese horario ya pasó. Elegí otro.");
        renderTimeSlots();
        return;
      }
      draftBooking.time = time;
      renderTimeSlots();
      updateSelectionPreview();
    });

    container.appendChild(btn);
  });
}

function updateSelectionPreview() {
  const preview = document.getElementById("selection-preview");
  const confirmBtn = document.getElementById("btn-confirm-booking");

  if (draftBooking.barber && draftBooking.date && draftBooking.time) {
    preview.innerHTML = `
      <strong>${draftBooking.service}</strong> con <strong>${draftBooking.barber}</strong> ·
      ${formatReadableDate(draftBooking.date)} a las <strong>${draftBooking.time} hs</strong> (${formatMoney(draftBooking.price)})
    `;
    confirmBtn.disabled = false;
  } else {
    preview.textContent = "Completá barbero, día y horario para confirmar.";
    confirmBtn.disabled = true;
  }
}

function setupBookingConfirm() {
  const confirmBtn = document.getElementById("btn-confirm-booking");

  confirmBtn.addEventListener("click", async () => {
    if (!currentUser) {
      showToast("Iniciá sesión para reservar.");
      return;
    }

    const selectedBarberObj = barbersDB.find(b => b.name === draftBooking.barber);
    if (!selectedBarberObj || selectedBarberObj.active === false) {
      showToast("Ese barbero no está disponible. Elegí otro.");
      renderBarbers();
      return;
    }

    if (!draftBooking.service || !draftBooking.barber || !draftBooking.date || !draftBooking.time) {
      showToast("Completá todos los datos del turno.");
      return;
    }

    if (isSlotTimePassed(draftBooking.date, draftBooking.time)) {
      showToast("Ese horario ya pasó. Elegí un turno disponible.");
      draftBooking.time = null;
      renderTimeSlots();
      updateSelectionPreview();
      return;
    }

    const duplicate = bookingsDB.some(b =>
      isBookingUpcoming(b) &&
      b.service === draftBooking.service &&
      b.barber === draftBooking.barber &&
      b.date === draftBooking.date &&
      b.time === draftBooking.time
    );

    if (duplicate) {
      showToast("Ese horario para este servicio acaba de ocuparse. Elegí otro.");
      renderTimeSlots();
      return;
    }

    confirmBtn.disabled = true;
    confirmBtn.textContent = "RESERVANDO...";

    try {
      const clientName =
        currentUserProfile?.name ||
        currentUser.displayName ||
        (currentUser.email ? currentUser.email.split("@")[0] : "Cliente");
      const clientPhone = currentUserProfile?.phone || "";

      await db.collection("bookings").add({
        clientUid: currentUser.uid,
        clientEmail: currentUser.email || "",
        clientName,
        clientPhone,
        service: draftBooking.service,
        price: Number(draftBooking.price) || SERVICES[draftBooking.service]?.price || 0,
        duration: Number(draftBooking.duration) || SERVICES[draftBooking.service]?.duration || 40,
        barber: draftBooking.barber,
        date: draftBooking.date,
        time: draftBooking.time,
        status: "confirmed",
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      showToast("¡Turno confirmado!");
      draftBooking.time = null;
      renderClientBookings();
      showView("my-bookings-view");
    } catch (err) {
      console.error("Error al guardar turno:", err);
      showToast("No se pudo confirmar el turno. Intentá de nuevo.");
    } finally {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "CONFIRMAR TURNO";
      updateSelectionPreview();
    }
  });
}

// Mis Turnos (Cliente)
function updateClientBadgeCount() {
  const badge = document.getElementById("client-bookings-count");
  if (!badge || !currentUser) return;
  const mine = bookingsDB.filter(b => b.clientUid === currentUser.uid && isBookingUpcoming(b));
  badge.textContent = String(mine.length);
}

function renderClientBookings() {
  const list = document.getElementById("client-bookings-list");
  if (!list || !currentUser) return;

  const mine = bookingsDB.filter(b => b.clientUid === currentUser.uid);
  updateClientBadgeCount();

  if (mine.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        Todavía no tenés turnos reservados. Elegí un servicio para sacar el tuyo.
      </div>
    `;
    return;
  }

  list.innerHTML = "";
  mine.forEach(booking => {
    const past = isBookingPast(booking);
    const gcalUrl = buildGoogleCalendarUrl(booking);

    const card = document.createElement("div");
    card.className = `booking-item${past ? " is-past" : ""}`;
    card.innerHTML = `
      <div class="booking-main">
        <h4>
          ${booking.service} con ${booking.barber}
          ${past ? `<span class="badge-past">Turno ya pasado</span>` : ""}
        </h4>
        <div class="booking-meta">
          <span>📅 ${formatReadableDate(booking.date)}</span>
          <span>🕒 ${booking.time} hs</span>
          <span>⏱ ${booking.duration || 40} min</span>
        </div>
      </div>
      <div class="booking-right">
        <span class="booking-price">${formatMoney(booking.price)}</span>
        <div class="booking-actions-row">
          ${!past ? `
            <a class="btn-reminder" href="${gcalUrl}" target="_blank" rel="noopener noreferrer">
              + Calendario
            </a>
            <button class="btn-danger-soft btn-cancel-booking" type="button" data-id="${booking.id}">
              Cancelar
            </button>
          ` : ""}
        </div>
      </div>
    `;

    const cancelBtn = card.querySelector(".btn-cancel-booking");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", async () => {
        try {
          await db.collection("bookings").doc(booking.id).delete();
          showToast("Turno cancelado.");
        } catch (err) {
          console.error("Error al cancelar turno:", err);
          showToast("No se pudo cancelar el turno.");
        }
      });
    }

    list.appendChild(card);
  });
}

// Panel Administrador
function renderAdminBarbersAvailability() {
  const container = document.getElementById("admin-barbers-availability");
  if (!container) return;
  container.innerHTML = "";

  barbersDB.forEach(barber => {
    const isActive = barber.active !== false;
    const card = document.createElement("div");
    card.className = "barber-toggle-card";
    card.innerHTML = `
      <div class="barber-toggle-info">
        <strong>${barber.name}</strong>
        <span>${isActive ? "Disponible para turnos" : "Pausado / No disponible"}</span>
      </div>
      <button
        type="button"
        class="btn-toggle-status ${isActive ? "active" : "inactive"}"
      >
        ${isActive ? "Disponible" : "No disponible"}
      </button>
    `;

    const toggleBtn = card.querySelector(".btn-toggle-status");
    toggleBtn.addEventListener("click", async () => {
      const nextActive = !isActive;
      try {
        await db.collection("barbers").doc(barber.id).set(
          {
            id: barber.id,
            name: barber.name,
            role: barber.role,
            active: nextActive,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          },
          { merge: true }
        );
        showToast(
          nextActive
            ? `${barber.name} marcado como disponible.`
            : `${barber.name} marcado como no disponible.`
        );
      } catch (err) {
        console.error("Error al actualizar disponibilidad:", err);
        showToast("No se pudo actualizar la disponibilidad.");
      }
    });

    container.appendChild(card);
  });
}

function getValidBookingDocId(booking) {
  if (!booking || typeof booking !== "object") return "";
  const rawId =
    booking.docId ||
    booking._docId ||
    booking.firestoreId ||
    booking.documentId ||
    booking.id ||
    "";
  if (typeof rawId !== "string" && typeof rawId !== "number") return "";
  const cleanId = String(rawId).trim();
  if (!cleanId || cleanId.includes("/")) return "";
  return cleanId;
}

function createAdminBookingCard(booking, options = {}) {
  const { allowDelete = true, showPastBadge = true } = options;
  const past = isBookingPast(booking);
  const safeId = getValidBookingDocId(booking);

  const card = document.createElement("div");
  card.className = `booking-item${past && showPastBadge ? " is-past" : ""}`;
  card.innerHTML = `
    <div class="booking-main">
      <h4>
        ${booking.clientName || "Cliente"} — ${booking.service}
        ${past && showPastBadge ? `<span class="badge-past">Turno ya pasado</span>` : ""}
      </h4>
      <div class="booking-meta">
        <span>✂️ Barbero: <strong>${booking.barber}</strong></span>
        <span>📅 ${formatReadableDate(booking.date)}</span>
        <span>🕒 ${booking.time} hs</span>
        ${booking.clientPhone ? `<span>📱 ${booking.clientPhone}</span>` : ""}
      </div>
    </div>
    <div class="booking-right">
      <span class="booking-price">${formatMoney(booking.price)}</span>
      <div class="booking-actions-row">
        ${allowDelete ? `
          <button class="btn-danger-soft" type="button" data-id="${safeId}">
            Eliminar
          </button>
        ` : ""}
      </div>
    </div>
  `;

  const delBtn = card.querySelector(".btn-danger-soft");
  if (delBtn) {
    delBtn.addEventListener("click", async () => {
      if (!safeId || !db || typeof db.collection !== "function") {
        console.error("ID de turno inválido o Firestore no disponible:", booking);
        showToast("No se pudo eliminar el turno.");
        return;
      }

      try {
        const docRef = db.collection("bookings").doc(safeId);
        await docRef.delete();
        const checkSnap = await docRef.get();
        if (checkSnap.exists) {
          throw new Error("El documento sigue existiendo en Firestore tras delete().");
        }
        bookingsDB = bookingsDB.filter(item => getValidBookingDocId(item) !== safeId);
        card.remove();
        updateClientBadgeCount();
        renderAdminBookings();
        showToast("Turno eliminado de la agenda.");
      } catch (err) {
        console.error("Error al eliminar turno en Firestore:", err);
        showToast("No se pudo borrar en la base de datos (revisá permisos o consola).");
        delBtn.disabled = false;
      }
    });
  }

  return card;
}

function renderAdminWeekdayTabs() {
  const tabsContainer = document.getElementById("admin-weekday-tabs");
  if (!tabsContainer) return;
  tabsContainer.innerHTML = "";

  WEEKDAYS_MON_TO_SAT.forEach(day => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "tab";
    btn.setAttribute("aria-selected", String(selectedHistoryWeekday === day.index));
    btn.className = `weekday-tab${selectedHistoryWeekday === day.index ? " active" : ""}`;
    btn.textContent = day.label;

    btn.addEventListener("click", () => {
      selectedHistoryWeekday = day.index;
      renderAdminWeekdayTabs();
      renderAdminHistoryForSelectedDay();
    });

    tabsContainer.appendChild(btn);
  });
}

function renderAdminHistoryForSelectedDay() {
  const contentContainer = document.getElementById("admin-history-day-content");
  if (!contentContainer) return;

  const baseList = adminFilter === "ALL"
    ? bookingsDB
    : bookingsDB.filter(b => b.barber === adminFilter);

  const dayBookings = baseList.filter(b => getWeekdayIndexFromISO(b.date) === selectedHistoryWeekday);
  const dayObj = WEEKDAYS_MON_TO_SAT.find(d => d.index === selectedHistoryWeekday);
  const dayLabel = dayObj ? dayObj.label : "Día";

  contentContainer.innerHTML = "";

  if (dayBookings.length === 0) {
    contentContainer.innerHTML = `
      <div class="empty-state">
        No hay turnos registrados los <strong>${dayLabel}</strong>${adminFilter !== "ALL" ? ` para ${adminFilter}` : ""}.
      </div>
    `;
    return;
  }

  dayBookings.forEach(booking => {
    contentContainer.appendChild(
      createAdminBookingCard(booking, { allowDelete: true, showPastBadge: true })
    );
  });
}

function renderAdminBookings() {
  const list = document.getElementById("admin-bookings-list");
  if (!list) return;

  const todayISO = getTodayISO();
  const totalCount = bookingsDB.length;
  const todayCount = bookingsDB.filter(b => b.date === todayISO).length;
  const revenue = bookingsDB.reduce((acc, b) => acc + (Number(b.price) || 0), 0);

  document.getElementById("stat-total").textContent = String(totalCount);
  document.getElementById("stat-today").textContent = String(todayCount);
  document.getElementById("stat-revenue").textContent = formatMoney(revenue);

  const filtered = adminFilter === "ALL"
    ? bookingsDB
    : bookingsDB.filter(b => b.barber === adminFilter);

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        No hay turnos registrados para este filtro.
      </div>
    `;
  } else {
    list.innerHTML = "";
    filtered.forEach(booking => {
      list.appendChild(
        createAdminBookingCard(booking, { allowDelete: true, showPastBadge: true })
      );
    });
  }

  renderAdminWeekdayTabs();
  renderAdminHistoryForSelectedDay();
}

function setupAdminUI() {
  document.querySelectorAll(".filter-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      adminFilter = chip.getAttribute("data-filter");
      renderAdminBookings();
    });
  });

  const savePricesBtn = document.getElementById("btn-save-prices");
  savePricesBtn.addEventListener("click", async () => {
    const inputs = document.querySelectorAll("[data-service-price]");
    const updates = [];

    inputs.forEach(input => {
      const serviceName = input.getAttribute("data-service-price");
      const numericPrice = Number(input.value);
      if (serviceName && !Number.isNaN(numericPrice) && numericPrice >= 0) {
        SERVICES[serviceName].price = numericPrice;
        const docId = serviceName
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");

        updates.push(
          db.collection("services").doc(docId).set(
            {
              name: serviceName,
              price: numericPrice,
              duration: SERVICES[serviceName].duration,
              updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            },
            { merge: true }
          )
        );
      }
    });

    try {
      await Promise.all(updates);
      renderServicePricesUI();
      showToast("Precios actualizados en tiempo real.");
    } catch (err) {
      console.error("Error guardando precios:", err);
      showToast("No se pudieron guardar los precios.");
    }
  });

  const toggleHistoryBtn = document.getElementById("btn-toggle-history");
  const historyPanel = document.getElementById("admin-history-panel");
  const historyLabel = document.getElementById("history-toggle-label");

  toggleHistoryBtn.addEventListener("click", () => {
    isHistoryOpen = !isHistoryOpen;
    toggleHistoryBtn.setAttribute("aria-expanded", String(isHistoryOpen));
    historyPanel.hidden = !isHistoryOpen;
    historyLabel.textContent = isHistoryOpen ? "Ocultar historial" : "Ver historial";
    if (isHistoryOpen) {
      renderAdminWeekdayTabs();
      renderAdminHistoryForSelectedDay();
    }
  });
}

// Observador de estado de autenticación
auth.onAuthStateChanged(async user => {
  currentUser = user;

  if (!user) {
    currentUserProfile = null;
    bookingsDB = [];
    stopRealtimeListeners();
    showView("auth-view");
    return;
  }

  try {
    const userDoc = await db.collection("users").doc(user.uid).get();
    currentUserProfile = userDoc.exists ? userDoc.data() : { email: user.email };
  } catch (err) {
    console.error("Error leyendo perfil de usuario:", err);
    currentUserProfile = { email: user.email };
  }

  startRealtimeListeners(user);

  if (isAdminUser(user)) {
    renderServicePricesUI();
    renderAdminBarbersAvailability();
    renderAdminBookings();
    showView("admin-view");
  } else {
    const displayName =
      currentUserProfile?.name ||
      user.displayName ||
      (user.email ? user.email.split("@")[0] : "Cliente");
    document.getElementById("client-welcome").textContent = `Hola, ${displayName}`;
    renderServicePricesUI();
    renderClientBookings();
    showView("services-view");
  }
});

// Inicialización
document.addEventListener("DOMContentLoaded", () => {
  setupAuthUI();
  setupServicesUI();
  setupBookingConfirm();
  setupAdminUI();
});