import axios from "axios";

const PAGE_SIZE = 200;

/** Every product the filters match, in the browser. The server hands out at most 200 at a time. */
export async function fetchAllProducts(filters = {}) {
  const products = [];
  for (let page = 1; ; page += 1) {
    const { data } = await axios.get("/api/products", { params: { ...filters, limit: PAGE_SIZE, page } });
    const rows = Array.isArray(data?.data) ? data.data : [];
    products.push(...rows);
    if (rows.length < PAGE_SIZE || products.length >= Number(data?.total || 0)) break;
  }
  // A product added while the pages were loading can appear on two of them
  return [...new Map(products.map((product) => [product._id, product])).values()];
}
