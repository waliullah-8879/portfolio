export function getEmbeddableImageUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return value

    try {
        const url = new URL(value.trim())
        if (url.hostname !== 'drive.google.com') return value

        const pathId = url.pathname.match(/^\/file\/d\/([^/]+)/)?.[1]
        const fileId = pathId || url.searchParams.get('id')

        return fileId
            ? `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`
            : value
    } catch {
        return value
    }
}
