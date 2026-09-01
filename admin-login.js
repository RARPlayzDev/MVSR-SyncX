import { supabase } from './src/lib/supabase.js';

document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value.trim();
    
    const btn = document.getElementById('login-btn');
    const spinner = document.getElementById('login-spinner');
    const errorContainer = document.getElementById('error-container');
    const errorText = document.getElementById('error-text');
    
    // UI Loading state
    btn.querySelector('span').style.display = 'none';
    btn.querySelector('i').style.display = 'none';
    spinner.style.display = 'block';
    errorContainer.style.display = 'none';
    
    try {
        // Standard auth check
        const { data, error } = await supabase
            .from('admin_users')
            .select('*')
            .eq('email', email)
            .eq('password', password)
            .single();

        if (error || !data) {
            throw new Error("Invalid email or password access denied.");
        }

        // Set session and redirect
        localStorage.setItem('admin_session', data.email);
        window.location.href = '/admin.html';
        
    } catch (error) {
        console.error('Login error:', error);
        errorText.textContent = error.message.includes('Invalid') ? "Invalid email or password." : "Connection failed. Please try again.";
        errorContainer.style.display = 'block';
        
        // Reset UI
        btn.querySelector('span').style.display = 'inline-block';
        btn.querySelector('i').style.display = 'inline-block';
        spinner.style.display = 'none';
    }
});

// Auto-redirect if already logged in
window.addEventListener('DOMContentLoaded', () => {
    if (localStorage.getItem('admin_session')) {
        window.location.href = '/admin.html';
    }
});
