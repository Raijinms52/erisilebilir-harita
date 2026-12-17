/* ---------- Supabase bağlantısı ---------- */

const SUPABASE_URL = "https://ioyqxbpxvcgimyrmauuf.supabase.co";
const SUPABASE_KEY = "sb_publishable_jD1SE3Sc2-07Vmb9CJ5OOw_gxY007IH";

const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// Veritabanındaki "kind" değeri ile koddaki alan adı eşleşmesi
const KIND_TO_FIELD = {
    main: "image",
    ramp: "rampImage",
    toilet: "toiletImage",
    elevator: "elevatorImage"
};

/* ---------- Harita ---------- */

const map = L.map('map').setView([39.9255, 32.8663], 12);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap'
}).addTo(map);

// Mekân simgesi (resim dosyası gerekmez)
const placeIcon = L.divIcon({
    className: "place-pin",
    html: "♿",
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -34]
});

let places = [];
let markers = [];

/* ---------- Veritabanından veri çekme ---------- */

async function loadPlaces() {

    const placesResult = await db.from("places").select("*").order("id");
    if (placesResult.error) throw placesResult.error;

    // Sadece onaylı fotoğraflar gelir (güvenlik kuralı bunu zaten sağlıyor)
    const photosResult = await db
        .from("photos")
        .select("place_id, kind, path, created_at")
        .eq("approved", true)
        .order("created_at");
    if (photosResult.error) throw photosResult.error;

    const loaded = placesResult.data.map(p => ({
        id: p.id,
        name: p.name,
        lat: p.lat,
        lng: p.lng,
        ramp: p.ramp,
        toilet: p.toilet,
        elevator: p.elevator,
        image: "",
        rampImage: "",
        toiletImage: "",
        elevatorImage: ""
    }));

    // Her tür için en son onaylanan fotoğraf kullanılır
    photosResult.data.forEach(photo => {
        const place = loaded.find(p => p.id === photo.place_id);
        const field = KIND_TO_FIELD[photo.kind];
        if (place && field) {
            place[field] = db.storage
                .from("place-photos")
                .getPublicUrl(photo.path).data.publicUrl;
        }
    });

    return loaded;
}

/* ---------- Fotoğraf yükleme ---------- */

// Fotoğrafı küçült ve JPEG'e çevir (depolama limiti 2 MB)
function resizeImage(file, maxSize = 1000) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("Resim okunamadı"));
        };
        img.onload = () => {
            URL.revokeObjectURL(url);
            const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(blob => {
                blob ? resolve(blob) : reject(new Error("Resim dönüştürülemedi"));
            }, "image/jpeg", 0.75);
        };
        img.src = url;
    });
}

// Fotoğrafı depoya yükle ve onay bekleyen kayıt olarak ekle
async function uploadPhoto(place, kind, file) {

    const blob = await resizeImage(file);
    const path = `${place.id}/${kind}-${Date.now()}.jpg`;

    const upload = await db.storage
        .from("place-photos")
        .upload(path, blob, { contentType: "image/jpeg" });
    if (upload.error) throw upload.error;

    const insert = await db.from("photos").insert({
        place_id: place.id,
        kind: kind,
        path: path,
        approved: false
    });
    if (insert.error) throw insert.error;
}

/* ---------- Yardımcılar ---------- */

// Metni güvenli hale getir
function escapeHTML(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}

// Erişilebilirlik rozeti (renge bağlı kalmasın diye ✓ / ✕ ve metin içerir)
function badge(label, exists) {
    return `<span class="badge ${exists ? "on" : "off"}">
                <span aria-hidden="true">${exists ? "✓" : "✕"}</span>
                ${label}<span class="sr-only"> ${exists ? "var" : "yok"}</span>
            </span>`;
}

// "Fotoğraf ekle" butonu
function uploadButton(kind, label) {
    return `<button type="button" class="upload-btn" data-kind="${kind}">
                Fotoğraf ekle<span class="sr-only">: ${label}</span>
            </button>`;
}

// Fotoğraf alanı oluşturma
function createPhoto(title, exists, photo, kind) {

    const status = exists
        ? '<span class="status-yes">Var</span>'
        : '<span class="status-no">Bulunmuyor</span>';

    let imageArea = "";

    if (exists && photo) {
        imageArea = `<img src="${escapeHTML(photo)}" alt="${escapeHTML(title)} fotoğrafı">`;
    } else if (exists) {
        imageArea = `<div class="no-photo">Fotoğraf henüz eklenmemiş.</div>
                     ${uploadButton(kind, title)}
                     <p class="help-text">Maalesef bu mekânın ${title.toLocaleLowerCase("tr-TR")} fotoğrafı mevcut değil. Kullanıcı olarak eklerseniz mutluluk duyarız.</p>`;
    } else {
        imageArea = '<div class="no-photo">Bu mekânda bulunmuyor.</div>';
    }

    return `
        <div class="photo-section">
            <strong>${title}</strong>
            <p>${status}</p>
            ${imageArea}
        </div>
    `;
}

// Yükleme sonucu mesajı
function setNote(text, isError) {
    const note = document.getElementById("uploadNote");
    if (!note) return;
    note.textContent = text;
    note.style.color = isError ? "#c0392b" : "#087e55";
}

// Mekan detaylarını göster
function showDetails(place) {

    const details = document.getElementById("placeDetails");

    details.innerHTML = `
        <h3>${escapeHTML(place.name)}</h3>

        ${
            place.image
            ? `<img class="place-main-photo"
                src="${escapeHTML(place.image)}" alt="${escapeHTML(place.name)}">`
            : `<div class="no-photo">Mekân fotoğrafı henüz eklenmemiş.</div>
               ${uploadButton("main", "Mekân")}`
        }

        <h3>Erişilebilirlik Bilgileri</h3>

        ${createPhoto("Rampa", place.ramp, place.rampImage, "ramp")}
        ${createPhoto("Engelli Tuvaleti", place.toilet, place.toiletImage, "toilet")}
        ${createPhoto("Asansör", place.elevator, place.elevatorImage, "elevator")}

        <p class="upload-note" id="uploadNote" role="status"></p>
    `;

    // "Fotoğraf ekle" butonlarını bağla
    details.querySelectorAll(".upload-btn").forEach(btn => {
        btn.addEventListener("click", () => {

            const input = document.createElement("input");
            input.type = "file";
            input.accept = "image/*";

            input.addEventListener("change", async () => {
                const file = input.files[0];
                if (!file) return;

                btn.disabled = true;
                setNote("Fotoğraf yükleniyor...", false);

                try {
                    await uploadPhoto(place, btn.dataset.kind, file);
                    btn.textContent = "Gönderildi";
                    setNote("Fotoğrafın alındı. Onaylandıktan sonra sitede görünecek.", false);
                } catch (e) {
                    console.error(e);
                    btn.disabled = false;
                    setNote("Fotoğraf gönderilemedi. Daha sonra tekrar dene.", true);
                }
            });

            input.click();
        });
    });

    // Detay panelini görünür alana getir
    details.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- Liste ve harita ---------- */

function showPlaces(placeArray) {

    markers.forEach(marker => map.removeLayer(marker));
    markers = [];

    const list = document.getElementById("placeList");

    list.innerHTML = "<h3>Mekânlar</h3>";

    if (placeArray.length === 0) {
        list.innerHTML += '<p class="empty-message">Aramanla eşleşen mekân bulunamadı. Filtreleri değiştirmeyi dene.</p>';
        return;
    }

    placeArray.forEach(place => {

        const marker = L.marker([place.lat, place.lng], { icon: placeIcon }).addTo(map);

        marker.bindPopup(`<strong>${escapeHTML(place.name)}</strong>`);

        marker.on("click", () => {
            showDetails(place);
        });

        markers.push(marker);

        const item = document.createElement("button");
        item.type = "button";
        item.className = "place-item";

        item.innerHTML = `
            <strong>${escapeHTML(place.name)}</strong>
            <span class="badges">
                ${badge("Rampa", place.ramp)}
                ${badge("Asansör", place.elevator)}
                ${badge("Engelli tuvaleti", place.toilet)}
            </span>
        `;

        item.addEventListener("click", () => {
            map.setView([place.lat, place.lng], 16);
            marker.openPopup();
            showDetails(place);
        });

        list.appendChild(item);
    });

    const group = L.featureGroup(markers);
    map.fitBounds(group.getBounds().pad(0.3), { maxZoom: 16 });
}

/* ---------- Arama ve filtreleme ---------- */

function applyFilters() {

    const search = document.getElementById("searchInput")
        .value.toLocaleLowerCase("tr-TR");

    const ramp = document.getElementById("rampFilter").checked;
    const elevator = document.getElementById("elevatorFilter").checked;
    const toilet = document.getElementById("toiletFilter").checked;

    const filtered = places.filter(place => {

        return place.name.toLocaleLowerCase("tr-TR").includes(search) &&
            (!ramp || place.ramp) &&
            (!elevator || place.elevator) &&
            (!toilet || place.toilet);
    });

    showPlaces(filtered);
}

document.getElementById("filterButton")
    .addEventListener("click", applyFilters);

document.getElementById("searchInput")
    .addEventListener("input", applyFilters);

["rampFilter", "elevatorFilter", "toiletFilter"].forEach(id => {
    document.getElementById(id).addEventListener("change", applyFilters);
});

/* ---------- İlk açılış ---------- */

async function init() {

    const list = document.getElementById("placeList");
    list.innerHTML = "<h3>Mekânlar</h3><p>Mekânlar yükleniyor...</p>";

    try {
        places = await loadPlaces();
        applyFilters();
    } catch (e) {
        console.error(e);
        list.innerHTML = '<h3>Mekânlar</h3><p class="empty-message">Mekânlar yüklenemedi. Sayfayı yenileyip tekrar dene.</p>';
    }
}

init();
