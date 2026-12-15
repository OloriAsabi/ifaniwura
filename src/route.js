// Routes live in the hash (#stock, #product/<id>, …) so links can be bookmarked.
export const readRoute = () => {
  const [page = 'stock', id] = location.hash.replace(/^#/, '').split('/');
  return { page: page || 'stock', id };
};
export const go = (page, id) => { location.hash = id ? `${page}/${id}` : page; };
