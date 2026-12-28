import axios from 'axios'

// In production one server gives out both the pages and the API, so the address is the page's own.
export const API_URL = (import.meta.env.VITE_API_URL
  || (import.meta.env.DEV ? 'http://localhost:8080' : window.location.origin))
  .replace(/\/(api\/?)?$/, '')

/** Full address of an uploaded picture, or null if there is none. */
export const toUrl = (path) => {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}/${path.replace(/^\//, '')}`
}

const api = axios.create({
  baseURL: `${API_URL}/api`,
  withCredentials: true,
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('pask_token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && window.location.pathname !== '/login') {
      localStorage.removeItem('pask_token')
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)

export default api
