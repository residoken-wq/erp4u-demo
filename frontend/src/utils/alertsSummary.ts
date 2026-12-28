import api from './api';
import { pendingRequest } from './pendingRequest';

export const getAlertsSummary = pendingRequest(
  () => api.get('/alerts/summary'),
  () => localStorage.getItem('token'),
);
