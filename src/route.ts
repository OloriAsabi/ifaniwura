// Routes live in the hash (#stock, #product/<id>, …) so links can be bookmarked.
export interface Route { page: string; id?: string }

export const readRoute = (): Route => {
  const [page = 'stock', id] = location.hash.replace(/^#/, '').split('/');
  return { page: page || 'stock', id };
};
export const go = (page: string, id?: string): void => { location.hash = id ? `${page}/${id}` : page; };
