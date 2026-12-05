/**
 * Browser only: turns a photo someone picked into a small square profile
 * picture, and keeps it in the `avatars` bucket.
 *
 * A phone photo is several megabytes and thousands of pixels wide; a profile
 * picture is shown at 40 to 96 pixels. So the picture is cut to a square from
 * its middle, scaled to 512 pixels and encoded again before anything is sent:
 * what is uploaded is a few tens of kilobytes whatever was picked.
 */

import type { SupabaseClient } from "@supabase/supabase-js"

export const AVATAR_BUCKET = "avatars"
/** The side of the stored square, in pixels: twice the largest size it is shown at, for sharp screens. */
export const AVATAR_SIDE = 512
/** What the bucket accepts at most (see the migration); the encoder stays far under it. */
const BUCKET_LIMIT = 512 * 1024

export type AvatarFailure =
  /** Not a picture the browser can open (a document, a damaged file, a format it does not know). */
  | "unreadable"
  /** Could not be made small enough, or the browser could not encode it. */
  | "encode"
  /** The upload or the save did not go through. */
  | "upload"

export class AvatarError extends Error {
  constructor(public reason: AvatarFailure) {
    super(reason)
  }
}

/** Opens the file as pixels, turned the way the camera held it. */
async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" })
    } catch {
      // Some browsers open through an <img> what they will not through createImageBitmap.
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = "async"
    image.src = url
    await image.decode()
    return image
  } catch {
    throw new AvatarError("unreadable")
  } finally {
    URL.revokeObjectURL(url)
  }
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

/**
 * The middle square of a picture, 512 pixels a side, as WebP (JPEG where the
 * browser cannot write WebP). A picture smaller than that is not blown up.
 */
export async function compressAvatar(file: Blob): Promise<Blob> {
  const source = await decode(file)
  const width = "naturalWidth" in source ? source.naturalWidth : source.width
  const height = "naturalHeight" in source ? source.naturalHeight : source.height
  if (!width || !height) throw new AvatarError("unreadable")

  const crop = Math.min(width, height)
  const side = Math.min(AVATAR_SIDE, crop)
  const canvas = document.createElement("canvas")
  canvas.width = side
  canvas.height = side
  const context = canvas.getContext("2d")
  if (!context) throw new AvatarError("encode")
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = "high"
  // A picture with see-through parts gets a white ground: JPEG has none, and a page behind it may be dark.
  context.fillStyle = "#fff"
  context.fillRect(0, 0, side, side)
  context.drawImage(source, (width - crop) / 2, (height - crop) / 2, crop, crop, 0, 0, side, side)
  if ("close" in source) source.close()

  // A browser that cannot write the type asked for quietly writes PNG instead, which for a photo is many times
  // larger: so the type that came back is checked, and JPEG is the fallback every browser has.
  for (const [type, quality] of [
    ["image/webp", 0.82],
    ["image/jpeg", 0.85],
    ["image/jpeg", 0.7],
  ] as const) {
    const blob = await encode(canvas, type, quality)
    if (blob && blob.type === type && blob.size <= BUCKET_LIMIT) return blob
  }
  throw new AvatarError("encode")
}

/** The path inside the bucket of one of our own pictures, or null for any other address (a Google picture, say). */
export function avatarPath(url: string | null | undefined): string | null {
  if (!url) return null
  const marker = `/storage/v1/object/public/${AVATAR_BUCKET}/`
  const at = url.indexOf(marker)
  return at === -1 ? null : decodeURIComponent(url.slice(at + marker.length).split("?")[0])
}

/**
 * Makes the picture small, stores it under the person's own folder with a new
 * name each time (so no browser or cache shows the old one), points their
 * profile at it and removes the one it replaces. Says the new address.
 */
export async function uploadAvatar(supabase: SupabaseClient, userId: string, file: Blob, previousUrl: string | null): Promise<string> {
  const picture = await compressAvatar(file)
  const name = `${userId}/${crypto.randomUUID()}.${picture.type === "image/webp" ? "webp" : "jpg"}`
  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(name, picture, { contentType: picture.type, cacheControl: "31536000", upsert: false })
  if (uploadError) throw new AvatarError("upload")

  const url = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(name).data.publicUrl
  const { error: saveError } = await supabase.from("users").update({ avatar_url: url, updated_at: new Date().toISOString() }).eq("id", userId)
  if (saveError) {
    // Not left behind: nothing points at it.
    await supabase.storage.from(AVATAR_BUCKET).remove([name])
    throw new AvatarError("upload")
  }

  const previous = avatarPath(previousUrl)
  if (previous && previous.startsWith(`${userId}/`)) await supabase.storage.from(AVATAR_BUCKET).remove([previous])
  return url
}

/** Takes the picture off the profile, and out of the bucket when it was one of ours. */
export async function removeAvatar(supabase: SupabaseClient, userId: string, currentUrl: string | null): Promise<void> {
  const { error } = await supabase.from("users").update({ avatar_url: null, updated_at: new Date().toISOString() }).eq("id", userId)
  if (error) throw new AvatarError("upload")
  const current = avatarPath(currentUrl)
  if (current && current.startsWith(`${userId}/`)) await supabase.storage.from(AVATAR_BUCKET).remove([current])
}
