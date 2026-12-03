export const MAX_IMAGE_FILE_BYTES = 5 * 1_000 * 1_000;

/**
 * Why an image file picked from the filesystem could not be read.
 */
export type ImageFileReadError = 'file-too-large' | 'file-unreadable';
