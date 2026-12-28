/** Номер версии открытой страницы; его вписывает сборка, в разработке номера нет. */
export function pageBuildVersion(): string | undefined {
  return document.querySelector<HTMLMetaElement>('meta[name="build-version"]')?.content;
}
