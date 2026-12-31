// The desktop build pins its own service here. No search or fallback.
export const serviceSocket = () => process.env.REX_WORKERS_SOCKET;
