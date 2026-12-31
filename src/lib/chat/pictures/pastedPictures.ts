/** The pictures among what was dragged or copied. */
export const picturesIn = (data: DataTransfer | null): File[] => [...data?.files ?? []].filter((f) => f.type.startsWith('image/'));

/** The pictures of a paste. Office programs put a picture of the text beside the text: then the words are meant. */
export const pastedPictures = (data: DataTransfer): File[] => (data.types.includes('text/plain') ? [] : picturesIn(data));
