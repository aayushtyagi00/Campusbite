export const menuPhotoFile = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export function menuPhotoPath(photo: string, shop: string) {
  const prefix = "menu:" + shop + "/";
  return photo.startsWith(prefix) && menuPhotoFile.test(photo.slice(prefix.length)) ? photo.slice(5) : null;
}
