export const PROJECT_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const LOGO_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const PROJECT_UPLOAD_MIME_EXTENSIONS: Record<string, readonly string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt"],
  "text/csv": ["csv"],
  "application/zip": ["zip"],
  "application/msword": ["doc"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.ms-powerpoint": ["ppt"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["pptx"],
  "video/mp4": ["mp4"],
  "video/webm": ["webm"],
  "audio/mpeg": ["mp3"],
  "audio/wav": ["wav"],
  "audio/ogg": ["ogg"],
  "audio/flac": ["flac"],
};
export const PROJECT_UPLOAD_ACCEPT = Object.keys(PROJECT_UPLOAD_MIME_EXTENSIONS).join(",");
export const LOGO_UPLOAD_ACCEPT = ["image/png", "image/jpeg", "image/gif", "image/webp"].join(",");
