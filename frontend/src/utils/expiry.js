const hasValidExpiry = (enabled, value) => enabled === 1 && !!value && Number.isFinite(Date.parse(value));

export const hasCertificateEstimate = (monitor) => hasValidExpiry(monitor?.check_ssl, monitor?.cert_expiry);
export const hasDomainExpiry = (monitor) => hasValidExpiry(monitor?.check_domain, monitor?.domain_expiry);
