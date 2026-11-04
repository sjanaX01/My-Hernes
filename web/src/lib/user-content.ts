import type { UserContent } from "./api";

export type AttachmentFile = { id: string; file: File };
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(["txt", "md", "csv", "json", "xml", "yaml", "yml", "log", "py", "js", "jsx", "ts", "tsx", "html", "css", "toml", "ini", "sh", "rs", "go", "sql"]);
const TEXT_MIMES = new Set(["application/json", "application/xml", "application/javascript", "application/x-yaml"]);
const IMAGE_MIMES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
export const ACCEPTED_FILES = "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*," + Array.from(TEXT_EXTENSIONS, ext => "." + ext).join(",");

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}

export async function prepareUserContent(text: string, files: File[]): Promise<UserContent[]> {
  const content: UserContent[] = text.trim() ? [{ type: "text", text: text.trim() }] : [];
  if (files.length + content.length > 16) throw new Error("Send at most 16 content blocks per message.");
  if (files.reduce((sum, file) => sum + file.size, new TextEncoder().encode(text).length) > 20 * 1024 * 1024) {
    throw new Error("Combined message content must be at most 20 MiB.");
  }
  for (const file of files) {
    if (!file.size || file.size > MAX_FILE_BYTES) throw new Error(file.name + ": files must contain between 1 byte and 10 MiB.");
    const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
    const mime = file.type.split(";")[0].trim().toLowerCase() || IMAGE_MIMES[extension] || (extension === "pdf" ? "application/pdf" : "");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (Object.values(IMAGE_MIMES).includes(mime)) {
      content.push({ type: "image", filename: file.name, mime_type: mime, base64: encodeBase64(bytes) });
    } else if (mime === "application/pdf") {
      content.push({ type: "file", filename: file.name, mime_type: mime, base64: encodeBase64(bytes) });
    } else if (mime.startsWith("text/") || TEXT_MIMES.has(mime) || TEXT_EXTENSIONS.has(extension)) {
      let decoded: string;
      try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new Error(file.name + ": text files must use UTF-8 encoding."); }
      content.push({ type: "file", filename: file.name, mime_type: mime.startsWith("text/") || TEXT_MIMES.has(mime) ? mime : "text/plain", text: decoded });
    } else throw new Error(file.name + ": unsupported file type. Choose a text file, PDF, PNG, JPEG, WebP or GIF.");
  }
  if (!content.length) throw new Error("Write a message or attach a file.");
  return content;
}
