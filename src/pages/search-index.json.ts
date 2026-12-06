import type { APIRoute } from 'astro';
import { buildSearchItems, getPublishedPosts } from '../utils/posts';

export const GET: APIRoute = async () => {
  const base = import.meta.env.BASE_URL;
  const allPosts = await getPublishedPosts();
  const items = buildSearchItems(allPosts, base);
  return new Response(JSON.stringify(items), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
