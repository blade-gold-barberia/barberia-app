const firebaseConfig = {
  apiKey: "AIzaSyA7VUYf5ijy3EJX_zQMEB7hJywnvUu7Qrw",
  authDomain: "barberia-app-cce2e.firebaseapp.com",
  projectId: "barberia-app-cce2e",
  storageBucket: "barberia-app-cce2e.firebasestorage.app",
  messagingSenderId: "369498800337",
  appId: "1:369498800337:web:5110b632037f6fd35685f0"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// ================= ESTADO Y DATOS INICIALES =================
const ADMIN_EMAIL = "admin@barberia.com";
const ADMIN_PASS = "admin123";

// Bloques de 40 minutos dentro del horario laboral (09:00-13:00 y 15:00-20:00)
const MORNING_SLOTS = ["09:00", "09:40", "10:20", "11:00", "11:40", "12:20"];
const AFTERNOON_SLOTS = ["15:00", "15:40", "16:20", "17:00", "17:40", "18:20", "19:00", "19:40"];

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

let currentUser = JSON.parse(localStorage.getItem("barber_current_user")) || null;
let usersDB = JSON.parse(localStorage.getItem("barber_users")) || [];
let bookingsDB = JSON.parse(localStorage.getItem("barber_bookings")) || [];

// Estado temporal de reserva
let draftBooking = {
  service: null,
  price: 0,
  notes: "",
  barber: "Mateo (Master)",
  date: "",
  time: ""
};

// ================= UTILIDADES DE PANTALLAS =================
function showScreen(screenId) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(screenId).classList.add("active");
  window.scrollTo(0, 0);
}

function saveDB() {
  localStorage.setItem("barber_users", JSON.stringify(usersDB));
  localStorage.setItem("barber_bookings", JSON.stringify(bookingsDB));
  localStorage.setItem("barber_current_user", JSON.stringify(currentUser));
}

// ================= 1. LÓGICA DE LOGIN Y REGISTRO =================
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

// Registro de nuevo cliente
formRegister.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("reg-name").value.trim();
  const phone = document.getElementById("reg-phone").value.trim();
  const email = document.getElementById("reg-email").value.trim().toLowerCase();
  const pass = document.getElementById("reg-pass").value;

  if (usersDB.some(u => u.email === email)) {
    alert("Este correo ya está registrado. Iniciá sesión.");
    return;
  }

  const newUser = { name, phone, email, pass, role: "client" };
  usersDB.push(newUser);
  currentUser = newUser;
  saveDB();
  initClientHome();
});

// Inicio de sesión
formLogin.addEventListener("submit", (e) => {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  const pass = document.getElementById("login-pass").value;

  // Verificar si es el Administrador (Barbero)
  if (email === ADMIN_EMAIL && pass === ADMIN_PASS) {
    currentUser = { name: "Barbero Admin", email, role: "admin" };
    saveDB();
    initAdminPanel();
    return;
  }

  const found = usersDB.find(u => u.email === email && u.pass === pass);
  if (!found) {
    alert("Correo o contraseña incorrectos. Si sos nuevo, registrate abajo.");
    return;
  }

  currentUser = found;
  saveDB();
  initClientHome();
});

function logout() {
  currentUser = null;
  localStorage.removeItem("barber_current_user");
  showScreen("screen-auth");
}

document.getElementById("btn-logout-client").addEventListener("click", logout);
document.getElementById("btn-logout-admin").addEventListener("click", logout);

// ================= 2. MENÚ PRINCIPAL (SERVICIOS) =================
function initClientHome() {
  document.getElementById("user-display-name").textContent = currentUser.name.split(" ")[0];
  
  // Resetear selección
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

    // Mostrar botón flotante Siguiente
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

  // Configurar fecha mínima = hoy
  const today = new Date().toISOString().split("T")[0];
  const dateInput = document.getElementById("booking-date");
  dateInput.min = today;
  if (!dateInput.value) dateInput.value = today;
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

// Selección de barbero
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

// Cambio de fecha
document.getElementById("booking-date").addEventListener("change", (e) => {
  draftBooking.date = e.target.value;
  draftBooking.time = "";
  document.getElementById("btn-confirm-booking").disabled = true;
  renderTimeSlots();
});

// Renderizar horarios bloqueando los ya reservados para ese servicio, barbero y fecha
function renderTimeSlots() {
  const morningContainer = document.getElementById("morning-slots");
  const afternoonContainer = document.getElementById("afternoon-slots");
  morningContainer.innerHTML = "";
  afternoonContainer.innerHTML = "";

  const createSlotButton = (time) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slot-btn";
    btn.textContent = time;

    // Verificar si ya está ocupado para ese servicio, barbero y esa fecha
    const isOccupied = bookingsDB.some(b =>
      b.service === draftBooking.service &&
      b.barber === draftBooking.barber &&
      b.date === draftBooking.date &&
      b.time === time
    );

    if (isOccupied) {
      btn.classList.add("occupied");
      btn.disabled = true;
      btn.title = "Horario ocupado para este servicio";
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

// Confirmar turno y pasar a Mis Turnos
document.getElementById("btn-confirm-booking").addEventListener("click", () => {
  const livePrice = getServicePriceByName(draftBooking.service) || draftBooking.price;

  const newBooking = {
    id: Date.now(),
    clientName: currentUser.name,
    clientEmail: currentUser.email,
    clientPhone: currentUser.phone,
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

  const myBookings = bookingsDB.filter(b => b.clientEmail === currentUser.email);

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

  container.innerHTML = myBookings.map(b => `
    <div class="turn-card">
      <span class="turn-badge"><i class="ri-checkbox-circle-fill"></i> TURNO CONFIRMADO</span>
      <h3>${b.service} — ${formatARS(b.price || 0)}</h3>
      <p class="turn-detail"><i class="ri-user-star-line"></i> Barbero: <strong>${b.barber}</strong></p>
      <p class="turn-detail"><i class="ri-calendar-line"></i> Fecha: <strong>${b.date}</strong> a las <strong>${b.time} hs</strong></p>
      <div class="turn-note"><strong>Detalle:</strong> ${b.notes}</div>
      <button class="btn-cancel" onclick="cancelClientBooking(${b.id})">
        <i class="ri-close-circle-line"></i> CANCELAR TURNO CON TIEMPO
      </button>
    </div>
  `).join("");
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
const WEEKDAY_NAMES = {
  0: "Domingo",
  1: "Lunes",
  2: "Martes",
  3: "Miércoles",
  4: "Jueves",
  5: "Viernes",
  6: "Sábado"
};

// Convierte "YYYY-MM-DD" al día de la semana (0 = Domingo ... 6 = Sábado) sin desfase horario
function getWeekdayFromISO(dateStr) {
  if (!dateStr) return null;
  const parts = dateStr.split("-");
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const d = new Date(year, month, day);
  return Number.isNaN(d.getTime()) ? null : d.getDay();
}

function initAdminPanel() {
  applyServicePricesToUI();
  renderAdminBookings();
  showScreen("screen-admin");
}

document.getElementById("admin-filter-barber").addEventListener("change", renderAdminBookings);
document.getElementById("admin-filter-day").addEventListener("change", renderAdminBookings);

function renderAdminBookings() {
  const daySelect = document.getElementById("admin-filter-day");
  const barberFilter = document.getElementById("admin-filter-barber").value;
  const listContainer = document.getElementById("admin-bookings-list");

  if (!daySelect || !listContainer) return;

  const selectedDay = daySelect.value;

  const filtered = bookingsDB.filter(b => {
    const matchesBarber = barberFilter === "ALL" || b.barber === barberFilter;
    const bookingDay = getWeekdayFromISO(b.date);
    const matchesDay = selectedDay === "ALL" || String(bookingDay) === selectedDay;

    return matchesBarber && matchesDay;
  });

  // Ordenar por fecha y hora
  filtered.sort((a, b) => `${a.date || ""} ${a.time || ""}`.localeCompare(`${b.date || ""} ${b.time || ""}`));

  // Actualizar estadísticas según el filtro activo
  document.getElementById("stat-total-turns").textContent = filtered.length;
  const totalMoney = filtered.reduce((acc, item) => acc + (Number(item.price) || 0), 0);
  document.getElementById("stat-total-money").textContent = formatARS(totalMoney);

  if (filtered.length === 0) {
    const dayLabel = selectedDay === "ALL" ? "" : ` los ${WEEKDAY_NAMES[Number(selectedDay)]}s`;
    listContainer.innerHTML = `<p style="text-align:center; color:var(--text-muted); margin-top:20px;">No hay turnos agendados${dayLabel}.</p>`;
    return;
  }

  listContainer.innerHTML = filtered.map(b => {
    const dayNum = getWeekdayFromISO(b.date);
    const dayText = dayNum !== null ? `${WEEKDAY_NAMES[dayNum]} ` : "";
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
          <a href="https://wa.me/549${(b.clientPhone || "").replace(/\D/g,'')}?text=Hola%20${encodeURIComponent(b.clientName)},%20te%20escribimos%20de%20la%20barber%C3%ADa%20por%20tu%20turno%20de%20las%20${b.time}." 
             target="_blank" class="btn-small-wa">
            <i class="ri-whatsapp-line"></i> WhatsApp (${b.clientPhone})
          </a>
          <button class="btn-small-del" onclick="adminDeleteBooking(${b.id})" title="Cancelar o Finalizar">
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
    }
  }
};

// ================= INICIO AUTOMÁTICO SI HAY SESIÓN =================
if (currentUser) {
  if (currentUser.role === "admin") initAdminPanel();
  else initClientHome();
}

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