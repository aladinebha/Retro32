/** Which files may be sounds. The browser and the engine say later whether they are. */
export const mayBeSound = (f: { type: string; name: string }): boolean => f.type.startsWith('audio/') || /\.(wav|mp3|ogg|oga|opus|m4a|aac|flac)$/i.test(f.name);
