export function downloadBlob(blobOrText: Blob | string, filename: string): void {
  const blob =
    typeof blobOrText === "string"
      ? new Blob([blobOrText], { type: "text/plain;charset=utf-8" })
      : blobOrText
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    URL.revokeObjectURL(url)
  }
}
