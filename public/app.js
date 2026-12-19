import { getCurrentUser, signOut, saveDetection, submitFeedback } from "./db.js";
const user = await getCurrentUser();
if (!user) {
  window.location.href = "/auth.html";
}

document.getElementById("logoutBtn")?.addEventListener("click", signOut);

const $ = id => document.getElementById(id);
const controls = $("detector"), picker = $("photo"), preview = $("result");
let models = [], photo = null, busy = false, imageTicket = 0;
let currentSourceType = "upload";
let currentImageName = "";

function lock() {
  controls.disabled = busy || !models.length;
  picker.disabled = $("confidence").disabled = busy;
  $("detect").disabled = busy || !models.length || !photo;
  $("samples").querySelectorAll("button").forEach(button => button.disabled = busy);
}

const palette = ["#ffb323","#35dca1","#6cc5ff","#e98cff","#ff8e79"];
function color(label) {
  const example = {person:0, door:1, stairs:2};
  const n = example[label] ?? Array.from(label).reduce((sum,c) => sum + c.codePointAt(0), 0) % palette.length;
  return palette[n];
}

function display(boxes) {
  $("list").replaceChildren();
  $("count").textContent = boxes.length + (boxes.length === 1 ? " object" : " objects");
  if (!photo) return;
  const ratio = Math.min(1, 1600 / Math.max(photo.naturalWidth, photo.naturalHeight));
  preview.width = Math.max(1, Math.round(photo.naturalWidth * ratio));
  preview.height = Math.max(1, Math.round(photo.naturalHeight * ratio));
  const ctx = preview.getContext("2d");
  ctx.drawImage(photo, 0, 0, preview.width, preview.height);
  const sx = preview.width / photo.naturalWidth, sy = preview.height / photo.naturalHeight;
  const font = Math.max(15, Math.round(Math.max(preview.width, preview.height) / 35));
  ctx.font = "bold " + font + "px sans-serif"; ctx.lineWidth = Math.max(3, font / 5);
  for (const box of boxes) {
    const ink = color(box.label);
    const percent = Math.round(box.score * 100) + "%";
    const text = box.label + " " + percent;
    const x = box.left * sx, y = box.top * sy;
    ctx.strokeStyle = ink;
    ctx.strokeRect(x, y, (box.right - box.left) * sx, (box.bottom - box.top) * sy);
    const textWidth = ctx.measureText(text).width + 10;
    const tx = Math.max(0, Math.min(x, preview.width - textWidth));
    const ty = Math.max(0, y - font - 7);
    ctx.fillStyle = ink; ctx.fillRect(tx, ty, textWidth, font + 6);
    ctx.fillStyle = "#132c25"; ctx.fillText(text, tx + 5, ty + font);
    const li = document.createElement("li"), dot = document.createElement("span");
    dot.className = "dot"; dot.style.backgroundColor = ink;
    li.append(dot, document.createTextNode(box.label));
    if (models.length > 1) {
      const from = document.createElement("span"); from.className = "model-name"; from.textContent = box.model; li.append(from);
    }
    const score = document.createElement("strong"); score.textContent = percent; li.append(score);
    $("list").append(li);
  }
}

async function loadPhoto(url, description, isObjectURL = false) {
  const ticket = ++imageTicket;
  photo = null; preview.hidden = true; $("empty").hidden = false; display([]); lock();
  try {
    const next = new Image(); next.src = url; await next.decode();
    if (ticket !== imageTicket) return;
    photo = next; preview.hidden = false; $("empty").hidden = true;
    $("file-name").textContent = description; display([]);
    $("status").textContent = "Photo ready. Select Detect objects.";
  } catch {
    if (ticket === imageTicket) $("status").textContent = "This image could not be opened. Choose a JPG, PNG or WebP.";
  } finally {
    if (isObjectURL) URL.revokeObjectURL(url);
    lock();
  }
}

function resetResults() {
  if (photo) { display([]); $("status").textContent = "Select Detect objects to apply this setting."; }
}

let batchFiles = [];

picker.addEventListener("change", () => {
  const files = Array.from(picker.files || []);
  if (!files.length) return;

  if (files.length === 1) {
    batchFiles = [];
    $("batchResults").style.display = "none";
    const file = files[0];
    currentSourceType = file.name === "webcam-capture.jpg" ? "webcam" : "upload";
    currentImageName = file.name;
    loadPhoto(URL.createObjectURL(file), file.name, true);
  } else {
    batchFiles = files;
    currentSourceType = "batch";
    currentImageName = `${files.length} images`;
    // Preview the first image in the canvas
    loadPhoto(URL.createObjectURL(files[0]), `${files.length} images selected`, true);
    $("status").textContent = `${files.length} images queued. Click Detect objects to run batch.`;
    $("batchResults").style.display = "block";
    $("batchResults").innerHTML = `<strong>Queued:</strong> ${files.map(f => f.name).join(", ")}`;
  }
});

controls.addEventListener("change", resetResults);
$("confidence").addEventListener("input", () => {
  $("threshold").textContent = $("confidence").value + "%"; resetResults();
});

$("detect").addEventListener("click", async () => {
  if (busy || !photo) return;
  busy = true; lock(); display([]);
  // --- Batch / Multiple Image Detection ---
if (batchFiles.length > 1) {
  const batchBox = $("batchResults");
  batchBox.style.display = "block";
  batchBox.innerHTML = "<strong>Batch Progress:</strong><br>";
  const threshold = Number($("confidence").value) / 100;
  const selection = controls.value === "*" ? models : models.filter(m => m.id === controls.value);

  try {
    let totalFound = 0;
    for (let i = 0; i < batchFiles.length; i++) {
      const file = batchFiles[i];
      $("status").textContent = `Processing ${i + 1}/${batchFiles.length}: ${file.name}…`;

      const url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      await img.decode();
      URL.revokeObjectURL(url);

      const startTime = performance.now();
      const boxes = [];
      for (const model of selection) {
        boxes.push(...await Detector.run(img, model, threshold));
      }
      const inferenceTimeMs = performance.now() - startTime;
      totalFound += boxes.length;

      // Save each image's run to Supabase
      await saveDetection({
        modelId: selection.length === 1 ? selection[0].id : null,
        sourceType: "batch",
        imageName: file.name,
        confidenceThreshold: threshold,
        inferenceTimeMs,
        boxes: boxes.map(b => ({
          label: b.label,
          score: b.score,
          x: b.left,
          y: b.top,
          w: b.right - b.left,
          h: b.bottom - b.top,
        })),
      });

      batchBox.innerHTML += `• ${file.name}: <strong>${boxes.length} object(s)</strong> (${inferenceTimeMs.toFixed(1)} ms)<br>`;

      // Show the last processed image on the canvas
      if (i === batchFiles.length - 1) {
        photo = img;
        preview.hidden = false;
        $("empty").hidden = true;
        display(boxes);
        lastBoxes = boxes;
        $("resultActions").style.display = "flex";
      }
    }
    $("status").textContent = `Batch complete! Processed ${batchFiles.length} images (${totalFound} total objects).`;
  } catch (e) {
    $("status").textContent = "Batch detection failed: " + e.message;
  } finally {
    busy = false;
    lock();
  }
  return; // stop here so it doesn't also run the single-image code below
}
  const threshold = Number($("confidence").value) / 100;
  const selection = controls.value === "*" ? models : models.filter(m => m.id === controls.value);
  try {
    const startTime = performance.now();
    const boxes = [];
    for (const model of selection) {
      $("status").textContent = "Running " + model.title + "…";
      boxes.push(...await Detector.run(photo, model, threshold));
    }
    const inferenceTimeMs = performance.now() - startTime;
    boxes.sort((a, b) => b.score - a.score);
    display(boxes);
    lastBoxes = boxes;
    $("resultActions").style.display = "flex";

    if (boxes.length === 0) {
      $("status").textContent = `No objects detected (${inferenceTimeMs.toFixed(1)} ms).`;
    } else {
      const counts = {};
      for (const b of boxes) counts[b.label] = (counts[b.label] || 0) + 1;
      const summary = Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(", ");
      $("status").textContent = `Detected ${boxes.length} (${summary}) in ${inferenceTimeMs.toFixed(1)} ms.`;
    }

    try {
      const saved = await saveDetection({
        modelId: selection.length === 1 ? selection[0].id : null,
        sourceType: currentSourceType,
        imageName: currentImageName || "sample.jpg",
        confidenceThreshold: threshold,
        inferenceTimeMs,
        boxes: boxes.map(b => ({
          label: b.label,
          score: b.score,
          x: b.left,
          y: b.top,
          w: b.right - b.left,
          h: b.bottom - b.top,
        })),
      });
      window.lastDetectionId = saved.id;
    } catch (dbErr) {
      console.error("Failed to save to Supabase:", dbErr);
    }
  } catch (e) {
    $("status").textContent = "Detection failed. Check the model file and runtime in Network. " + e.message;
  } finally { busy = false; lock(); }
});

async function start() {
  try {
    if (!globalThis.ort) throw new Error("Browser runtime missing from /vendor/.");
    ort.env.wasm.wasmPaths = "/vendor/"; ort.env.wasm.numThreads = 1;
    const response = await fetch("/api/models");
    if (!response.ok) throw new Error("The model list could not be loaded.");
    models = await response.json();
    if (!Array.isArray(models) || !models.length) throw new Error("The model list is empty.");
    if (models.length > 1) controls.add(new Option("All listed detectors", "*"));
    for (const m of models) controls.add(new Option(m.title, m.id));
    $("status").textContent = "Choose a photo or try a sample.";
    const res = await fetch("/samples.json");
    if (res.ok) for (const sample of await res.json()) {
      const button = document.createElement("button"); button.type = "button"; button.textContent = sample.title;
      button.onclick = () => {
        picker.value = "";
        currentSourceType = "upload";
        currentImageName = sample.description || sample.title;
        loadPhoto(sample.file, sample.description);
      };
      $("samples").append(button);
    }
  } catch (e) { $("status").textContent = e.message; }
  lock();
}
start();

const startCameraBtn = document.getElementById("startCameraBtn");
const captureBtn = document.getElementById("captureBtn");
const stopCameraBtn = document.getElementById("stopCameraBtn");
const webcamVideo = document.getElementById("webcamVideo");
const fileInput = document.querySelector('input[type="file"]');

let mediaStream = null;

function stopWebcam() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  webcamVideo.srcObject = null;
  webcamVideo.style.display = "none";
  captureBtn.style.display = "none";
  stopCameraBtn.style.display = "none";
  startCameraBtn.style.display = "inline-block";
}

startCameraBtn?.addEventListener("click", async () => {
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });
    webcamVideo.srcObject = mediaStream;
    webcamVideo.style.display = "block";
    captureBtn.style.display = "inline-block";
    stopCameraBtn.style.display = "inline-block";
    startCameraBtn.style.display = "none";
  } catch (err) {
    alert("Could not access the camera: " + err.message);
  }
});

captureBtn?.addEventListener("click", () => {
  if (!webcamVideo.videoWidth || !webcamVideo.videoHeight) return;

  const canvas = document.createElement("canvas");
  canvas.width = webcamVideo.videoWidth;
  canvas.height = webcamVideo.videoHeight;
  canvas.getContext("2d").drawImage(webcamVideo, 0, 0, canvas.width, canvas.height);

  canvas.toBlob((blob) => {
    if (!blob || !fileInput) return;
    const file = new File([blob], "webcam-capture.jpg", { type: "image/jpeg" });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    fileInput.files = dataTransfer.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    stopWebcam();
  }, "image/jpeg", 0.92);
});

stopCameraBtn?.addEventListener("click", stopWebcam);

// --- Download Results & Feedback ---
let lastBoxes = [];

const origDisplay = display;
window.lastDetectionId = null;

$("downloadImgBtn")?.addEventListener("click", () => {
  if (preview.hidden) return;
  const a = document.createElement("a");
  a.download = `detection-${Date.now()}.png`;
  a.href = preview.toDataURL("image/png");
  a.click();
});

$("downloadJsonBtn")?.addEventListener("click", () => {
  const payload = {
    image: currentImageName || "capture.jpg",
    source: currentSourceType,
    timestamp: new Date().toISOString(),
    count: lastBoxes.length,
    detections: lastBoxes,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.download = `detection-${Date.now()}.json`;
  a.href = URL.createObjectURL(blob);
  a.click();
  URL.revokeObjectURL(a.href);
});

const fbModal = $("feedbackModal");
$("feedbackBtn")?.addEventListener("click", () => {
  if (!window.lastDetectionId) {
    $("status").textContent = "Run a detection first before submitting feedback.";
    return;
  }
  $("fbStatus").textContent = "";
  fbModal.style.display = "flex";
});
$("fbCancelBtn")?.addEventListener("click", () => { fbModal.style.display = "none"; });
$("fbSubmitBtn")?.addEventListener("click", async () => {
  $("fbStatus").textContent = "Submitting…";
  try {
    await submitFeedback({
      detectionId: window.lastDetectionId,
      feedbackType: $("fbType").value,
      expectedLabel: $("fbExpected").value.trim(),
      notes: $("fbNotes").value.trim(),
    });
    $("fbStatus").textContent = "Feedback saved!";
    setTimeout(() => { fbModal.style.display = "none"; }, 800);
  } catch (err) {
    $("fbStatus").textContent = "Error: " + err.message;
  }
});