export default {
  '/api/**': {
    target: 'http://localhost:3000',
    rewrite: (path) => path.replace(/^\/api\//, '/'),
    cookiePathRewrite: { '/auth': '/api/auth' },
  },
};
