// The WhatsApp speech bubble with the phone handset cut out of it (so it shows the colour of the button behind).
// Used white on a green button, like the real app's share target.
const WhatsAppLogo = ({ size = 28, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" className={className} aria-hidden="true">
    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zM8.6 6.9c.3-.1.6-.1.8.3l.9 1.9c.1.3 0 .5-.2.7l-.5.6c-.1.1-.1.3 0 .5.6 1 1.4 1.8 2.4 2.3.2.1.4.1.5-.1l.6-.7c.2-.2.4-.3.7-.2l1.9.9c.3.1.3.4.2.8-.3.9-1.2 1.5-2.2 1.3-2.9-.6-5.3-3-5.9-5.8-.2-1 .3-1.9 1.1-2.4z" />
  </svg>
);
export default WhatsAppLogo;
