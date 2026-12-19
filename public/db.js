import { supabase } from "./supabase.js";

// Require login or redirect to auth.html
export async function getCurrentUser() {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user ?? null;
}

export async function signOut() {
  await supabase.auth.signOut();
  window.location.href = "/auth.html";
}

// Save one detection run + all its bounding boxes
export async function saveDetection({
  modelId,
  sourceType, // 'upload' | 'webcam' | 'batch'
  imageName,
  confidenceThreshold,
  inferenceTimeMs,
  boxes, // [{ label, score, x, y, w, h }]
}) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Please log in to save detections.");

  const { data: det, error: detError } = await supabase
    .from("detections")
    .insert({
      user_id: user.id,
      model_id: modelId,
      source_type: sourceType,
      image_name: imageName || "capture.jpg",
      confidence_threshold: confidenceThreshold,
      inference_time_ms: Math.round(inferenceTimeMs * 100) / 100,
      total_objects: boxes.length,
    })
    .select()
    .single();

  if (detError) throw detError;

  if (boxes.length > 0) {
    const rows = boxes.map((b) => ({
      detection_id: det.id,
      class_name: b.label,
      confidence: b.score,
      bbox_x: b.x,
      bbox_y: b.y,
      bbox_w: b.w,
      bbox_h: b.h,
    }));

    const { error: objError } = await supabase
      .from("detection_objects")
      .insert(rows);

    if (objError) throw objError;
  }

  return det;
}

// Submit incorrect detection feedback
export async function submitFeedback({
  detectionId,
  feedbackType, // 'wrong_label' | 'missed_object' | 'false_positive' | 'bad_box'
  expectedLabel,
  notes,
}) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Please log in to submit feedback.");

  const { error } = await supabase.from("feedback").insert({
    detection_id: detectionId,
    user_id: user.id,
    feedback_type: feedbackType,
    expected_label: expectedLabel || null,
    notes: notes || null,
  });

  if (error) throw error;
}