import { supabase } from './src/lib/supabase.js';

document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value.trim();
  const btn = document.getElementById('admin-login-btn');
  const errBox = document.getElementById('error-box');
  btn.disabled = true;
  btn.innerHTML = '<span>Checking...</span><i class="fa-solid fa-circle-notch fa-spin"></i>';
  errBox.style.display = 'none';

  try {
    const { data, error } = await supabase
      .from('admin_users')
      .select('id')
      .eq('email', email)
      .eq('password', password)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Invalid email or password.');
    localStorage.setItem('admin_session', email);
    window.location.href = '/admin.html';
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
    btn.disabled = false;
    btn.innerHTML = '<span>Authorize Access</span><i class="fa-solid fa-arrow-right-to-bracket"></i>';
  }
});

window.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('admin_session')) window.location.href = '/admin.html';
});