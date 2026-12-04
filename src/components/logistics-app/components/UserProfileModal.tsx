import React, { useState, useEffect } from 'react';
import { formatPhoneNumber } from '../lib/formatters';
import { User, Branch } from '../types';
import { Camera, Key, Sliders, Check, Phone, User as UserIcon, Building, Mail, FileText, Upload, Sun, Moon, Monitor, Palette, Sparkles, CheckCircle2 } from 'lucide-react';
import { useTheme, type ThemeMode } from '../../ThemeProvider';
import { themes } from '../../../utils/themes';

import {
  GuitaristSvg,
  DispatcherSvg,
  DriverSvg,
  AdminSvg,
  renderUserAvatarHelper,
} from '../lib/avatarHelper';

export { GuitaristSvg, DispatcherSvg, DriverSvg, AdminSvg, renderUserAvatarHelper };

interface UserProfileModalProps {
  currentUser: User;
  branches: Branch[];
  initialTab?: 'info' | 'photo' | 'appearance' | 'password';
  onClose: () => void;
  onUpdateProfile: (updatedUser: User) => Promise<void>;
}

export default function UserProfileModal({
  currentUser,
  branches,
  initialTab = 'info',
  onClose,
  onUpdateProfile
}: UserProfileModalProps) {
  const [activeTab, setActiveTab] = useState<'info' | 'photo' | 'appearance' | 'password'>(initialTab);
  const { themeMode, setThemeMode, themeId, setTheme, theme: activeTheme } = useTheme();
  
  // Personal Info Form States
  const [name, setName] = useState(currentUser.name || '');
  const [email, setEmail] = useState(currentUser.email || '');
  const [phone, setPhone] = useState(currentUser.phone || '');
  const [associatedStoreId, setAssociatedStoreId] = useState(currentUser.associatedStoreId || '');
  const [driverLicenseExpire, setDriverLicenseExpire] = useState(currentUser.driverLicenseExpire || '');
  
  // Profile Photo/Avatar States
  const [avatarUrl, setAvatarUrl] = useState(currentUser.avatarUrl || '');
  const [dragActive, setDragActive] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // Password States
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Status and Alerts
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [activeTab]);

  const handleInfoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg("Name cannot be empty.");
      return;
    }
    if (!email.trim()) {
      setErrorMsg("Email cannot be empty.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const updated: User = {
        ...currentUser,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        associatedStoreId,
        driverLicenseExpire: driverLicenseExpire || undefined
      };
      await onUpdateProfile(updated);
      setSuccessMsg("Personal information updated successfully!");
    } catch (err: any) {
      setErrorMsg("Failed to save changes. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleAvatarSelect = async (avatarType: string) => {
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated: User = {
        ...currentUser,
        avatarUrl: avatarType
      };
      await onUpdateProfile(updated);
      setAvatarUrl(avatarType);
      setSuccessMsg("Profile avatar updated successfully!");
    } catch (err) {
      setErrorMsg("Failed to update avatar.");
    } finally {
      setLoading(false);
    }
  };

  const processFile = (file: File) => {
    setFileError(null);
    if (!file.type.startsWith('image/')) {
      setFileError('Please upload an image file (PNG, JPG, SVG, WebP).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFileError('Image must be smaller than 2MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async (e) => {
      const base64 = e.target?.result as string;
      if (base64) {
        setLoading(true);
        try {
          const updated: User = {
            ...currentUser,
            avatarUrl: base64
          };
          await onUpdateProfile(updated);
          setAvatarUrl(base64);
          setSuccessMsg("Custom profile photo uploaded and saved!");
        } catch (err) {
          setFileError("Failed to save custom image.");
        } finally {
          setLoading(false);
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      processFile(e.target.files[0]);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const userCurrentDbPass = currentUser.password || "";
    if (currentPassword !== userCurrentDbPass) {
      setErrorMsg("The current password you entered is incorrect.");
      return;
    }
    if (newPassword.trim() === '') {
      setErrorMsg("New password cannot be empty.");
      return;
    }
    if (newPassword === '123456') {
      setErrorMsg("For security reasons, '123456' is not allowed. Choose a stronger password.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMsg("New passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const updated: User = {
        ...currentUser,
        password: newPassword
      };
      await onUpdateProfile(updated);
      setSuccessMsg("Password changed successfully!");
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setErrorMsg("Failed to update password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in" id="profile-management-modal">
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-100 dark:border-slate-800 text-slate-800 dark:text-slate-100 flex flex-col md:flex-row overflow-hidden max-h-[90vh] animate-fade-in">
        
        {/* Sidebar Nav */}
        <div className="bg-slate-50 dark:bg-slate-850 border-r border-slate-100 dark:border-slate-800 p-5 md:w-56 shrink-0 flex flex-col justify-between">
          <div>
            <div className="flex items-center space-x-3 mb-6">
              {renderUserAvatarHelper(avatarUrl, currentUser.name, "h-11 w-11")}
              <div className="text-left font-sans">
                <p className="text-xs font-black text-slate-900 dark:text-slate-100 truncate max-w-[120px]">{currentUser.name}</p>
                <span className="inline-block text-[9px] font-mono font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-1.5 py-0.5 rounded border border-amber-100 dark:border-amber-800 mt-0.5">
                  {currentUser.role}
                </span>
              </div>
            </div>

            <nav className="space-y-1">
              <button
                onClick={() => setActiveTab('info')}
                className={`w-full flex items-center space-x-2.5 px-3 py-2.5 text-xs font-bold rounded-xl transition-all ${
                  activeTab === 'info'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Sliders className="h-4 w-4" />
                <span>Personal Info</span>
              </button>

              <button
                onClick={() => setActiveTab('photo')}
                className={`w-full flex items-center space-x-2.5 px-3 py-2.5 text-xs font-bold rounded-xl transition-all ${
                  activeTab === 'photo'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Camera className="h-4 w-4" />
                <span>Profile Photo</span>
              </button>

              <button
                onClick={() => setActiveTab('appearance')}
                className={`w-full flex items-center space-x-2.5 px-3 py-2.5 text-xs font-bold rounded-xl transition-all ${
                  activeTab === 'appearance'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Palette className="h-4 w-4" />
                <span>Theme & Modes</span>
              </button>

              <button
                onClick={() => setActiveTab('password')}
                className={`w-full flex items-center space-x-2.5 px-3 py-2.5 text-xs font-bold rounded-xl transition-all ${
                  activeTab === 'password'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Key className="h-4 w-4" />
                <span>Change Password</span>
              </button>
            </nav>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-center md:text-left mt-4 md:mt-0">
            <button
              onClick={onClose}
              className="text-xs font-black text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-all py-1.5 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl w-full cursor-pointer"
            >
              Done & Close
            </button>
          </div>
        </div>

        {/* Content Region */}
        <div className="flex-1 p-6 flex flex-col justify-between overflow-y-auto min-h-[350px] md:min-h-0 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-sans">
                {activeTab === 'info' && "Customize Profile Details"}
                {activeTab === 'photo' && "Select or Upload Photo"}
                {activeTab === 'appearance' && "Appearance & Display Modes"}
                {activeTab === 'password' && "Change Account Password"}
              </h3>
              <button
                onClick={onClose}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg p-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-all text-xs font-sans cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Error & Success Banners */}
            {errorMsg && (
              <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-100 dark:border-rose-900 rounded-xl p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start space-x-2">
                <span className="text-rose-500 font-bold shrink-0">⚠️</span>
                <span>{errorMsg}</span>
              </div>
            )}
            {successMsg && (
              <div className="bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-100 dark:border-emerald-900 rounded-xl p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-start space-x-2 animate-pulse">
                <span className="text-emerald-500 font-bold shrink-0">✅</span>
                <span>{successMsg}</span>
              </div>
            )}

            {/* TAB 1: Personal Info */}
            {activeTab === 'info' && (
              <form onSubmit={handleInfoSubmit} className="space-y-4 text-left">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <UserIcon className="h-3 w-3 text-slate-400" /> Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Mail className="h-3 w-3 text-slate-400" /> Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Phone className="h-3 w-3 text-slate-400" /> Phone Contact
                    </label>
                    <input
                      type="text"
                      value={phone}
                      placeholder="+1 (555) 019-2834"
                      onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Building className="h-3 w-3 text-slate-400" /> Associated Depot/Store
                    </label>
                    <select
                      value={associatedStoreId}
                      onChange={(e) => setAssociatedStoreId(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium"
                    >
                      <option value="">No Depot Affiliation</option>
                      {branches.map(b => (
                        <option key={b.id} value={b.id}>{b.name} ({b.id})</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <FileText className="h-3 w-3 text-slate-400" /> CDL / Driver's License Expiration
                    </label>
                    <input
                      type="date"
                      value={driverLicenseExpire}
                      onChange={(e) => setDriverLicenseExpire(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                  <button
                    type="submit"
                    disabled={loading}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-black text-xs px-4 py-2.5 rounded-xl transition-all cursor-pointer shadow-sm flex items-center gap-1.5"
                  >
                    {loading ? "Saving..." : "Save Information"}
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: Avatar Photo Selection */}
            {activeTab === 'photo' && (
              <div className="space-y-5 text-left">
                <div>
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">Preset Illustrated Avatars</h4>
                  <div className="grid grid-cols-4 gap-4">
                    <button
                      onClick={() => handleAvatarSelect('PRESET_GUITARIST')}
                      className={`relative rounded-2xl p-1.5 border-2 transition-all hover:scale-105 bg-slate-50 dark:bg-slate-800 flex flex-col items-center justify-center cursor-pointer ${
                        avatarUrl === 'PRESET_GUITARIST' ? 'border-blue-500 bg-blue-50/20 dark:bg-blue-950/30' : 'border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="h-12 w-12 rounded-full overflow-hidden mb-1"><GuitaristSvg /></div>
                      <span className="text-[9px] font-black text-slate-700 dark:text-slate-200">Guitarist</span>
                      {avatarUrl === 'PRESET_GUITARIST' && <div className="absolute top-1 right-1 bg-blue-500 text-white p-0.5 rounded-full"><Check className="h-2.5 w-2.5" /></div>}
                    </button>

                    <button
                      onClick={() => handleAvatarSelect('PRESET_DISPATCHER')}
                      className={`relative rounded-2xl p-1.5 border-2 transition-all hover:scale-105 bg-slate-50 dark:bg-slate-800 flex flex-col items-center justify-center cursor-pointer ${
                        avatarUrl === 'PRESET_DISPATCHER' ? 'border-blue-500 bg-blue-50/20 dark:bg-blue-950/30' : 'border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="h-12 w-12 rounded-full overflow-hidden mb-1"><DispatcherSvg /></div>
                      <span className="text-[9px] font-black text-slate-700 dark:text-slate-200">Planner</span>
                      {avatarUrl === 'PRESET_DISPATCHER' && <div className="absolute top-1 right-1 bg-blue-500 text-white p-0.5 rounded-full"><Check className="h-2.5 w-2.5" /></div>}
                    </button>

                    <button
                      onClick={() => handleAvatarSelect('PRESET_DRIVER')}
                      className={`relative rounded-2xl p-1.5 border-2 transition-all hover:scale-105 bg-slate-50 dark:bg-slate-800 flex flex-col items-center justify-center cursor-pointer ${
                        avatarUrl === 'PRESET_DRIVER' ? 'border-blue-500 bg-blue-50/20 dark:bg-blue-950/30' : 'border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="h-12 w-12 rounded-full overflow-hidden mb-1"><DriverSvg /></div>
                      <span className="text-[9px] font-black text-slate-700 dark:text-slate-200">Navigator</span>
                      {avatarUrl === 'PRESET_DRIVER' && <div className="absolute top-1 right-1 bg-blue-500 text-white p-0.5 rounded-full"><Check className="h-2.5 w-2.5" /></div>}
                    </button>

                    <button
                      onClick={() => handleAvatarSelect('PRESET_ADMIN')}
                      className={`relative rounded-2xl p-1.5 border-2 transition-all hover:scale-105 bg-slate-50 dark:bg-slate-800 flex flex-col items-center justify-center cursor-pointer ${
                        avatarUrl === 'PRESET_ADMIN' ? 'border-blue-500 bg-blue-50/20 dark:bg-blue-950/30' : 'border-transparent hover:border-slate-200 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="h-12 w-12 rounded-full overflow-hidden mb-1"><AdminSvg /></div>
                      <span className="text-[9px] font-black text-slate-700 dark:text-slate-200">HQ Director</span>
                      {avatarUrl === 'PRESET_ADMIN' && <div className="absolute top-1 right-1 bg-blue-500 text-white p-0.5 rounded-full"><Check className="h-2.5 w-2.5" /></div>}
                    </button>
                  </div>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">Or Upload a Custom Photo</h4>
                  
                  <div
                    onDragEnter={handleDrag}
                    onDragOver={handleDrag}
                    onDragLeave={handleDrag}
                    onDrop={handleDrop}
                    className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all flex flex-col items-center justify-center space-y-2 ${
                      dragActive ? 'border-blue-500 bg-blue-50/30 dark:bg-blue-950/30' : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <input
                      type="file"
                      id="avatar-file-upload"
                      className="hidden"
                      accept="image/*"
                      onChange={handleFileChange}
                    />
                    <label htmlFor="avatar-file-upload" className="cursor-pointer flex flex-col items-center justify-center">
                      <Upload className="h-7 w-7 text-slate-400 mb-1" />
                      <span className="text-xs font-black text-slate-700 dark:text-slate-200">Click to upload or drag & drop</span>
                      <span className="text-[10px] text-slate-400 mt-0.5">Supports PNG, JPG, WebP (Max 2MB)</span>
                    </label>
                  </div>

                  {fileError && <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-2 font-medium">⚠️ {fileError}</p>}
                </div>
              </div>
            )}

            {/* TAB 3: Appearance & Display Modes */}
            {activeTab === 'appearance' && (
              <div className="space-y-5 text-left animate-fade-in" id="appearance-settings-panel">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Display Theme Mode
                    </label>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">
                      Active: {themeMode.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">
                    Choose how ProSpaces Logistics renders across your desktop, dispatch stations, and mobile devices.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* Light Mode Card */}
                    <button
                      type="button"
                      onClick={() => setThemeMode('light')}
                      className={`p-3.5 rounded-2xl border text-left transition-all relative group cursor-pointer flex flex-col justify-between ${
                        themeMode === 'light'
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/40 ring-2 ring-blue-500/20 shadow-sm'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className={`p-2 rounded-xl ${themeMode === 'light' ? 'bg-blue-600 text-white' : 'bg-amber-100 dark:bg-slate-800 text-amber-600 dark:text-amber-400'}`}>
                          <Sun className="h-4 w-4" />
                        </div>
                        {themeMode === 'light' && (
                          <span className="h-2 w-2 rounded-full bg-blue-600 ring-4 ring-blue-100 dark:ring-blue-950" />
                        )}
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          Light Mode
                        </h4>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-1">
                          Daylight high-contrast layout for dispatch desks & bright offices.
                        </p>
                      </div>
                      
                      {/* Mini preview */}
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-1.5 space-y-1">
                        <div className="h-1.5 w-1/2 bg-blue-500 rounded-xs" />
                        <div className="h-1.5 w-full bg-slate-200 rounded-xs" />
                      </div>
                    </button>

                    {/* Dark Mode Card */}
                    <button
                      type="button"
                      onClick={() => setThemeMode('dark')}
                      className={`p-3.5 rounded-2xl border text-left transition-all relative group cursor-pointer flex flex-col justify-between ${
                        themeMode === 'dark'
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/40 ring-2 ring-blue-500/20 shadow-sm'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className={`p-2 rounded-xl ${themeMode === 'dark' ? 'bg-blue-600 text-white' : 'bg-indigo-100 dark:bg-slate-800 text-indigo-600 dark:text-indigo-400'}`}>
                          <Moon className="h-4 w-4" />
                        </div>
                        {themeMode === 'dark' && (
                          <span className="h-2 w-2 rounded-full bg-blue-600 ring-4 ring-blue-100 dark:ring-blue-950" />
                        )}
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          Dark Mode
                        </h4>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-1">
                          Low-glare dark palette optimized for fleet night shifts & low-light cabs.
                        </p>
                      </div>
                      
                      {/* Mini preview */}
                      <div className="mt-3 rounded-lg border border-slate-700 bg-slate-900 p-1.5 space-y-1">
                        <div className="h-1.5 w-1/2 bg-blue-500 rounded-xs" />
                        <div className="h-1.5 w-full bg-slate-700 rounded-xs" />
                      </div>
                    </button>

                    {/* System Sync Card */}
                    <button
                      type="button"
                      onClick={() => setThemeMode('system')}
                      className={`p-3.5 rounded-2xl border text-left transition-all relative group cursor-pointer flex flex-col justify-between ${
                        themeMode === 'system'
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/40 ring-2 ring-blue-500/20 shadow-sm'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className={`p-2 rounded-xl ${themeMode === 'system' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                          <Monitor className="h-4 w-4" />
                        </div>
                        {themeMode === 'system' && (
                          <span className="h-2 w-2 rounded-full bg-blue-600 ring-4 ring-blue-100 dark:ring-blue-950" />
                        )}
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          System Sync
                        </h4>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-1">
                          Automatically synchronizes with your device operating system setting.
                        </p>
                      </div>
                      
                      {/* Mini preview */}
                      <div className="mt-3 rounded-lg border border-slate-300 dark:border-slate-700 flex overflow-hidden h-7">
                        <div className="w-1/2 bg-slate-100 p-1">
                          <div className="h-1.5 w-full bg-blue-500 rounded-xs" />
                        </div>
                        <div className="w-1/2 bg-slate-900 p-1">
                          <div className="h-1.5 w-full bg-amber-400 rounded-xs" />
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Accent Color Palettes */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Color Palette Presets
                    </label>
                    <span className="text-[10px] text-slate-400 font-mono">
                      Current: {activeTheme?.name || 'Default'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {Object.values(themes).slice(0, 6).map((thm) => {
                      const isSelected = themeId === thm.id;
                      return (
                        <button
                          key={thm.id}
                          type="button"
                          onClick={() => setTheme(thm.id)}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                            isSelected
                              ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100 shadow-xs'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-850'
                          }`}
                        >
                          <div className="min-w-0 pr-2">
                            <p className="text-[11px] font-bold truncate text-slate-900 dark:text-slate-100">{thm.name}</p>
                            <p className="text-[9px] text-slate-400 truncate">{thm.isDark ? 'Dark Base' : 'Light Base'}</p>
                          </div>
                          <div className="flex items-center space-x-1 shrink-0">
                            <span 
                              className="h-3.5 w-3.5 rounded-full border border-black/10 shadow-xs" 
                              style={{ backgroundColor: thm.colors.primary }} 
                            />
                            <span 
                              className="h-3.5 w-3.5 rounded-full border border-black/10 shadow-xs" 
                              style={{ backgroundColor: thm.colors.accent }} 
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 rounded-xl p-3 flex items-center justify-between text-xs">
                  <div className="flex items-center space-x-2">
                    <Sparkles className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className="text-slate-600 dark:text-slate-300 text-[11px]">
                      Theme preferences are stored locally and automatically synchronized to your authenticated profile.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSuccessMsg("Theme preferences saved and applied!");
                      setTimeout(() => setSuccessMsg(null), 3000);
                    }}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-3 py-1.5 rounded-lg shrink-0 cursor-pointer shadow-xs transition-all"
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: Change Password */}
            {activeTab === 'password' && (
              <form onSubmit={handlePasswordSubmit} className="space-y-4 text-left">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Current Password</label>
                  <input
                    type="password"
                    required
                    placeholder="Enter current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">New Password</label>
                  <input
                    type="password"
                    required
                    placeholder="Min 6 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    placeholder="Repeat new password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:outline-none focus:border-blue-600 transition-all font-medium font-mono"
                  />
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                  <button
                    type="submit"
                    disabled={loading}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-black text-xs px-4 py-2.5 rounded-xl transition-all cursor-pointer shadow-sm flex items-center gap-1.5"
                  >
                    Change Password
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
