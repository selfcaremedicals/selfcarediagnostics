mkdir -p ~/backend
cat << 'EOF' > ~/backend/auth.gs
/* FILE: auth.gs */
/**
 * Selfcare Diagnostics - Authentication Layer (auth.gs) v5.9.1
 * Handles Patient Password Auth, SCDADMIN01 Master Admin, and SCDTECH / SCDLAB / SCDHC Unified Staff/Captain Roster
 * with Strict Role & Workspace Mapping, Live GPS, FCM Push Token & Cash Settlement Status Columns.
 */

var AuthAPI = {
  get DEV_MASTER_OTP() {
    return (typeof Config !== 'undefined' && Config.DEV_MASTER_OTP) ? Config.DEV_MASTER_OTP : '1234';
  },
  get OTP_EXPIRY_SECONDS() {
    return (typeof Config !== 'undefined' && Config.OTP_EXPIRY_SECONDS) ? Config.OTP_EXPIRY_SECONDS : 300;
  },
  get ADMIN_ID() {
    return (typeof Config !== 'undefined' && Config.ADMIN_ID) ? Config.ADMIN_ID : 'SCDADMIN01';
  },
  get ADMIN_PWD() {
    return (typeof Config !== 'undefined' && Config.ADMIN_PWD) ? Config.ADMIN_PWD : 'admin@123';
  },

  CUSTOMER_HEADERS: [
    'UserID', 'Mobile', 'Password', 'Salutation', 'Name', 'DOB', 'Email', 'Age', 'Gender',
    'BloodGroup', 'Address', 'Location', 'Role', 'Membership',
    'MembershipExpiry', 'MembershipPaymentID', 'CreatedAt', 'LastLoginAt'
  ],

  TECH_HEADERS: [
    'TechID', 'Name', 'LoginID', 'Password', 'Age', 'Gender', 'Phone', 'ZoneArea',
    'Location', 'Latitude', 'Longitude', 'IsOnline', 'FcmToken', 'LastLocationAt',
    'UpiID', 'UpiHolderName', 'AccountNo', 'IFSC', 'Rating', 'RatingCount',
    'CashSettledTotal', 'CashSettlementStatus', 'LastSettledAt', 'Status', 'CreatedAt'
  ],

  sanitizeCell: function(val) {
    if (typeof val === 'string' && /^[=+\-@\t\r]/.test(val)) {
      return "'" + val;
    }
    return val !== undefined && val !== null ? val : '';
  },

  ensureSheet: function(sheetName, defaultHeaders) {
    var ss = Database.getSpreadsheet();
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.appendRow(defaultHeaders);
      sheet.getRange(1, 1, 1, defaultHeaders.length).setFontWeight('bold').setBackground('#078866').setFontColor('#FFFFFF');
      sheet.setFrozenRows(1);
    } else {
      var lastCol = sheet.getLastColumn();
      if (lastCol > 0) {
        var existingHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
        for (var h = 0; h < defaultHeaders.length; h++) {
          if (existingHeaders.indexOf(defaultHeaders[h]) === -1) {
            sheet.getRange(1, lastCol + 1).setValue(defaultHeaders[h]).setFontWeight('bold');
            lastCol++;
          }
        }
      }
    }
    return sheet;
  },

  buildPatientSessionPayload: function(userRow, mobile) {
    var currentMembership = userRow.Membership || 'Regular';
    var currentExpiry = userRow.MembershipExpiry || '';
    if (currentMembership === 'Membership' && currentExpiry) {
      var expDate = new Date(currentExpiry);
      if (isNaN(expDate.getTime()) || expDate < new Date()) {
        currentMembership = 'Regular';
      }
    }

    return {
      success: true,
      userId: userRow.UserID || ('SCD_' + mobile),
      mobile: mobile,
      salutation: userRow.Salutation || 'Mr.',
      name: userRow.Name || 'Valued Customer',
      dob: userRow.DOB || '',
      email: userRow.Email || '',
      age: userRow.Age || '',
      gender: userRow.Gender || 'Male',
      bloodGroup: userRow.BloodGroup || 'O+',
      address: userRow.Address || '',
      location: userRow.Location || '',
      role: 'patient',
      membership: currentMembership,
      membershipExpiry: currentExpiry,
      token: 'LIFETIME_NABL_TOKEN_' + mobile
    };
  },

  initDatabase: function() {
    var ss = Database.getSpreadsheet();
    if (!ss) throw new Error('Spreadsheet could not be opened.');

    var nowIso = new Date().toISOString();
    var createdOrVerified = [];

    var techSheet = this.ensureSheet('Technicians', this.TECH_HEADERS);
    if (techSheet.getLastRow() <= 1) {
      techSheet.appendRow([
        'SCDADMIN01', 'Super Administrator', 'SCDADMIN01', this.ADMIN_PWD,
        '', 'Male', '7010174890', 'Vettuvankeni Head Office',
        '', '', '', 'FALSE', '', '',
        '', '', '', '', 5.0, 0,
        0, 'Cash Settled', '', 'Active', nowIso
      ]);

      techSheet.appendRow([
        'SCDTECH001', 'Mohamed Adamkani', 'SCDTECH001', 'Admin@123',
        '27', 'Male', '7010174890', 'Vettuvankeni, ECR & OMR',
        '', '', '', 'FALSE', '', '',
        '', 'Mohamed Adamkani', '', '', 4.9, 0,
        0, 'Cash Settled', '', 'Active', nowIso
      ]);
      createdOrVerified.push('Technicians (Seeded SCDADMIN01 & SCDTECH001)');
    } else {
      createdOrVerified.push('Technicians (Verified)');
    }

    this.ensureSheet('Customers', this.CUSTOMER_HEADERS);
    createdOrVerified.push('Customers (Verified)');

    return {
      success: true,
      message: 'Login database sheets (Customers & Technicians) ready!',
      details: createdOrVerified
    };
  },

  patientRegister: function(params) {
    params = params || {};
    var rawMobile = params.mobile || params.phone || '';
    var mobile = String(rawMobile).replace(/\D/g, '').slice(-10);
    var password = String(params.password || '').trim();

    if (!mobile || !/^[6-9]\d{9}$/.test(mobile)) {
      throw new Error('Please enter a valid 10-digit Indian mobile number.');
    }
    if (!password || password.length < 4) {
      throw new Error('Password must be at least 4 characters long.');
    }

    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(10000);
      this.ensureSheet('Customers', this.CUSTOMER_HEADERS);

      var nowIso = new Date().toISOString();
      var customers = Database.getSheetData('Customers');
      var existingUser = null;

      for (var i = 0; i < customers.length; i++) {
        var rowMobile = String(customers[i].Mobile || '').replace(/\D/g, '').slice(-10);
        if (rowMobile === mobile) {
          existingUser = customers[i];
          break;
        }
      }

      if (existingUser) {
        var existingPwd = String(existingUser.Password || '').trim();
        if (existingPwd) {
          throw new Error('Mobile number already registered. Please Login with your password.');
        }

        Database.updateRows('Customers', 'Mobile', mobile, {
          Password: this.sanitizeCell(password),
          Name: this.sanitizeCell(params.name || existingUser.Name || 'Valued Customer'),
          LastLoginAt: nowIso
        });
        existingUser.Password = password;
        return this.buildPatientSessionPayload(existingUser, mobile);
      }

      var newUserId = 'SCD_' + mobile;
      var newCustomer = {
        UserID: newUserId,
        Mobile: mobile,
        Password: this.sanitizeCell(password),
        Salutation: this.sanitizeCell(params.salutation || 'Mr.'),
        Name: this.sanitizeCell(params.name || 'Valued Customer'),
        DOB: this.sanitizeCell(params.dob || ''),
        Email: this.sanitizeCell(params.email || ''),
        Age: this.sanitizeCell(params.age || ''),
        Gender: this.sanitizeCell(params.gender || 'Male'),
        BloodGroup: this.sanitizeCell(params.bloodGroup || 'O+'),
        Address: this.sanitizeCell(params.address || ''),
        Location: this.sanitizeCell(params.location || ''),
        Role: 'patient',
        Membership: 'Regular',
        MembershipExpiry: '',
        MembershipPaymentID: '',
        CreatedAt: nowIso,
        LastLoginAt: nowIso
      };

      Database.appendRow('Customers', newCustomer);
      return this.buildPatientSessionPayload(newCustomer, mobile);
    } finally {
      lock.releaseLock();
    }
  },

  patientLogin: function(params) {
    params = params || {};
    var rawMobile = params.mobile || params.phone || '';
    var mobile = String(rawMobile).replace(/\D/g, '').slice(-10);
    var password = String(params.password || '').trim();

    if (!mobile || !/^[6-9]\d{9}$/.test(mobile)) {
      throw new Error('Please enter a valid 10-digit Indian mobile number.');
    }
    if (!password) {
      throw new Error('Please enter your password.');
    }

    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(10000);
      this.ensureSheet('Customers', this.CUSTOMER_HEADERS);

      var customers = Database.getSheetData('Customers');
      var matchedUser = null;

      for (var i = 0; i < customers.length; i++) {
        var rowMobile = String(customers[i].Mobile || '').replace(/\D/g, '').slice(-10);
        if (rowMobile === mobile) {
          matchedUser = customers[i];
          break;
        }
      }

      if (!matchedUser) {
        throw new Error('Mobile number not registered. Please click Sign Up to create an account.');
      }

      var savedPassword = String(matchedUser.Password || '').trim();
      if (!savedPassword) {
        throw new Error('Password not set for this account. Please click Sign Up to set your password.');
      }
      if (savedPassword !== password) {
        throw new Error('Incorrect password. Please try again.');
      }

      Database.updateRows('Customers', 'Mobile', mobile, {
        LastLoginAt: new Date().toISOString()
      });

      return this.buildPatientSessionPayload(matchedUser, mobile);
    } finally {
      lock.releaseLock();
    }
  },

  requestOtp: function(params) {
    params = params || {};
    var rawMobile = params.mobile || params.phone || '';
    var mobile = String(rawMobile).replace(/\D/g, '').slice(-10);
    if (!mobile || !/^[6-9]\d{9}$/.test(mobile)) {
      throw new Error('Please enter a valid 10-digit Indian mobile number.');
    }
    var dynamicOtp = Math.floor(1000 + Math.random() * 9000).toString();
    CacheService.getScriptCache().put('OTP_' + mobile, dynamicOtp, this.OTP_EXPIRY_SECONDS);
    return {
      success: true,
      mobile: mobile,
      devOtp: dynamicOtp,
      masterOtp: this.DEV_MASTER_OTP,
      expiresInSeconds: this.OTP_EXPIRY_SECONDS
    };
  },

  verifyOtp: function(params) {
    params = params || {};
    var mobile = String(params.mobile || params.phone || '').replace(/\D/g, '').slice(-10);
    var otp = String(params.otp || '').trim();
    if (!mobile || mobile.length !== 10) throw new Error('Invalid mobile number.');
    if (!otp) throw new Error('Please enter the OTP.');

    var cache = CacheService.getScriptCache();
    var cachedOtp = cache.get('OTP_' + mobile);
    var isValid = (otp === this.DEV_MASTER_OTP) || (cachedOtp && otp === cachedOtp);
    if (!isValid) throw new Error('Invalid OTP entered.');
    if (cachedOtp) cache.remove('OTP_' + mobile);

    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(10000);
      this.ensureSheet('Customers', this.CUSTOMER_HEADERS);

      var nowIso = new Date().toISOString();
      var customers = Database.getSheetData('Customers');
      var existingUser = null;

      for (var i = 0; i < customers.length; i++) {
        if (String(customers[i].Mobile || '').replace(/\D/g, '').slice(-10) === mobile) {
          existingUser = customers[i];
          break;
        }
      }

      if (existingUser) {
        Database.updateRows('Customers', 'Mobile', mobile, { LastLoginAt: nowIso });
      } else {
        existingUser = {
          UserID: 'SCD_' + mobile,
          Mobile: mobile,
          Password: '',
          Salutation: this.sanitizeCell(params.salutation || 'Mr.'),
          Name: this.sanitizeCell(params.name || 'Valued Customer'),
          DOB: this.sanitizeCell(params.dob || ''),
          Email: this.sanitizeCell(params.email || ''),
          Age: this.sanitizeCell(params.age || '28'),
          Gender: this.sanitizeCell(params.gender || 'Male'),
          BloodGroup: this.sanitizeCell(params.bloodGroup || 'O+'),
          Address: this.sanitizeCell(params.address || 'Chennai, Tamil Nadu'),
          Location: this.sanitizeCell(params.location || 'Chennai'),
          Role: 'patient',
          Membership: 'Regular',
          MembershipExpiry: '',
          MembershipPaymentID: '',
          CreatedAt: nowIso,
          LastLoginAt: nowIso
        };
        Database.appendRow('Customers', existingUser);
      }

      return this.buildPatientSessionPayload(existingUser, mobile);
    } finally {
      lock.releaseLock();
    }
  },

  staffLogin: function(params) {
    params = params || {};
    var rawId = String(params.id || params.captainId || params.techId || params.loginId || '').trim();
    var upperId = rawId.toUpperCase();
    var loginId = rawId.toLowerCase();
    var password = String(params.password || '').trim();

    if (!loginId || !password) {
      throw new Error('Please enter both ID and Password.');
    }

    if ((upperId === 'SCDADMIN01' || upperId === 'SCDADMIN' || loginId === 'admin@selfcare') && password === this.ADMIN_PWD) {
      return {
        success: true,
        userId: upperId.indexOf('SCDADMIN') === 0 ? upperId : 'SCDADMIN01',
        name: 'Super Administrator',
        role: 'admin',
        workspace: 'admin.html',
        token: 'SELFCARE_ADMIN_TOKEN_SECURE'
      };
    }

    this.ensureSheet('Technicians', this.TECH_HEADERS);
    var technicians = Database.getSheetData('Technicians');

    for (var i = 0; i < technicians.length; i++) {
      var t = technicians[i];
      var rowLoginId = String(t.LoginID || '').trim().toLowerCase();
      var rowTechId = String(t.TechID || '').trim().toLowerCase();
      var rowPwd = String(t.Password || '').trim();
      var status = String(t.Status || 'Active').trim().toLowerCase();

      if ((rowLoginId === loginId || rowTechId === loginId) && rowPwd === password) {
        if (status !== 'active') {
          throw new Error('Account is deactivated. Contact Admin.');
        }

        var assignedId = String(t.TechID || t.LoginID).trim();
        var upperAssigned = assignedId.toUpperCase();

        var resolvedRole = 'technician';
        var resolvedWorkspace = 'home-collection.html';
        if (upperAssigned.indexOf('SCDADMIN') === 0) {
          resolvedRole = 'admin';
          resolvedWorkspace = 'admin.html';
        } else if (upperAssigned.indexOf('SCDLAB') === 0) {
          resolvedRole = 'lab';
          resolvedWorkspace = 'technician.html';
        } else if (upperAssigned.indexOf('SCDHC') === 0) {
          resolvedRole = 'hclab';
          resolvedWorkspace = 'hclab.html';
        }

        var latVal = Number(t.Latitude || 0) || null;
        var lngVal = Number(t.Longitude || 0) || null;
        var locText = String(t.Location || (latVal && lngVal ? (latVal + ', ' + lngVal) : '')).trim();

        var staffObj = {
          id: assignedId,
          staffId: assignedId,
          captainId: assignedId,
          techId: assignedId,
          role: resolvedRole,
          workspace: resolvedWorkspace,
          name: t.Name,
          age: t.Age || '',
          gender: t.Gender || 'Male',
          mobile: String(t.Phone || '').replace(/\D/g, '').slice(-10),
          address: t.ZoneArea || 'Vettuvankeni, ECR & OMR',
          zone: t.ZoneArea || 'Vettuvankeni, ECR & OMR',
          lat: latVal,
          lng: lngVal,
          locationText: locText,
          upiId: t.UpiID || '',
          upiHolderName: t.UpiHolderName || t.Name || '',
          accountNo: t.AccountNo || '',
          ifsc: t.IFSC || '',
          rating: Number(t.Rating || 4.9),
          ratingCount: Number(t.RatingCount || 0),
          cashSettledTotal: Number(t.CashSettledTotal || 0),
          cashSettlementStatus: t.CashSettlementStatus || 'Cash Settled',
          lastSettledAt: t.LastSettledAt || ''
        };

        return {
          success: true,
          userId: assignedId,
          techId: assignedId,
          name: t.Name,
          loginId: assignedId,
          area: t.ZoneArea || 'Chennai Zone',
          zone: t.ZoneArea || 'Chennai Zone',
          locationText: locText,
          lat: latVal,
          lng: lngVal,
          upiId: t.UpiID || '',
          cashSettledTotal: Number(t.CashSettledTotal || 0),
          cashSettlementStatus: t.CashSettlementStatus || 'Cash Settled',
          role: resolvedRole,
          workspace: resolvedWorkspace,
          captain: staffObj,
          technician: staffObj,
          token: 'TECH_TOKEN_' + assignedId
        };
      }
    }

    throw new Error('Invalid ID or Password.');
  },

  createTechnician: function(params) {
    params = params || {};
    var name = this.sanitizeCell(String(params.name || '').trim());
    var loginId = this.sanitizeCell(String(params.loginId || params.id || params.captainId || '').trim());
    var password = String(params.password || params.pass || '').trim();
    var age = this.sanitizeCell(String(params.age || '').trim());
    var gender = this.sanitizeCell(String(params.gender || 'Male').trim());
    var phone = this.sanitizeCell(String(params.phone || params.mobile || '').replace(/\D/g, '').slice(-10));
    var area = this.sanitizeCell(String(params.area || params.zone || params.address || 'Vettuvankeni, ECR & OMR').trim());
    var locationText = this.sanitizeCell(String(params.location || params.locationText || '').trim());
    var lat = params.lat || '';
    var lng = params.lng || '';
    var upiId = this.sanitizeCell(String(params.upiId || '').trim());
    var upiHolderName = this.sanitizeCell(String(params.upiHolderName || name).trim());
    var accountNo = this.sanitizeCell(String(params.accountNo || '').trim());
    var ifsc = this.sanitizeCell(String(params.ifsc || '').trim().toUpperCase());
    var status = String(params.status || 'Active').trim();

    if (!name || !loginId || !password) {
      throw new Error('Name, ID, and Password are required.');
    }

    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(10000);
      this.ensureSheet('Technicians', this.TECH_HEADERS);

      var technicians = Database.getSheetData('Technicians');
      var exists = false;
      for (var i = 0; i < technicians.length; i++) {
        var existingLogin = String(technicians[i].LoginID || technicians[i].TechID || '').trim().toLowerCase();
        if (existingLogin === loginId.toLowerCase()) {
          exists = true;
          break;
        }
      }

      if (exists) {
        var updateFields = {
          Name: name,
          LoginID: loginId,
          Password: password,
          Age: age,
          Gender: gender,
          Phone: phone,
          ZoneArea: area,
          Location: locationText,
          Latitude: lat,
          Longitude: lng,
          UpiID: upiId,
          UpiHolderName: upiHolderName,
          AccountNo: accountNo,
          IFSC: ifsc,
          Status: status
        };
        if (params.cashSettledTotal !== undefined) {
          updateFields.CashSettledTotal = Number(params.cashSettledTotal || 0);
        }
        if (params.cashSettlementStatus !== undefined) {
          updateFields.CashSettlementStatus = this.sanitizeCell(params.cashSettlementStatus);
        }

        Database.updateRows('Technicians', 'TechID', loginId, updateFields);
      } else {
        Database.appendRow('Technicians', {
          TechID: loginId,
          Name: name,
          LoginID: loginId,
          Password: password,
          Age: age,
          Gender: gender,
          Phone: phone,
          ZoneArea: area,
          Location: locationText,
          Latitude: lat,
          Longitude: lng,
          IsOnline: 'FALSE',
          FcmToken: '',
          LastLocationAt: '',
          UpiID: upiId,
          UpiHolderName: upiHolderName,
          AccountNo: accountNo,
          IFSC: ifsc,
          Rating: 4.9,
          RatingCount: 0,
          CashSettledTotal: Number(params.cashSettledTotal || 0),
          CashSettlementStatus: params.cashSettlementStatus || 'Cash Settled',
          LastSettledAt: '',
          Status: status,
          CreatedAt: new Date().toISOString()
        });
      }

      return {
        success: true,
        id: loginId,
        techId: loginId,
        name: name,
        loginId: loginId,
        phone: phone,
        zone: area,
        location: locationText,
        upiId: upiId,
        cashSettledTotal: Number(params.cashSettledTotal || 0),
        cashSettlementStatus: params.cashSettlementStatus || 'Cash Settled',
        status: status
      };
    } finally {
      lock.releaseLock();
    }
  },

  getTechnicians: function() {
    this.ensureSheet('Technicians', this.TECH_HEADERS);
    var technicians = Database.getSheetData('Technicians');
    return technicians.map(function(t) {
      var idVal = String(t.TechID || t.LoginID || '').trim();
      var latVal = Number(t.Latitude || 0) || null;
      var lngVal = Number(t.Longitude || 0) || null;
      return {
        id: idVal,
        captainId: idVal,
        techId: idVal,
        name: t.Name || '',
        loginId: idVal,
        pass: t.Password || '',
        password: t.Password || '',
        age: t.Age || '',
        gender: t.Gender || 'Male',
        phone: String(t.Phone || '').replace(/\D/g, '').slice(-10),
        mobile: String(t.Phone || '').replace(/\D/g, '').slice(-10),
        address: t.ZoneArea || 'Vettuvankeni, ECR & OMR',
        zone: t.ZoneArea || 'Vettuvankeni, ECR & OMR',
        area: t.ZoneArea || 'Vettuvankeni, ECR & OMR',
        location: t.Location || (latVal && lngVal ? (latVal + ', ' + lngVal) : ''),
        locationText: t.Location || (latVal && lngVal ? (latVal + ', ' + lngVal) : ''),
        lat: latVal,
        lng: lngVal,
        isOnline: String(t.IsOnline || 'FALSE').toUpperCase() === 'TRUE',
        fcmToken: t.FcmToken || '',
        lastLocationAt: t.LastLocationAt || '',
        upiId: t.UpiID || '',
        upiHolderName: t.UpiHolderName || t.Name || '',
        accountNo: t.AccountNo || '',
        ifsc: t.IFSC || '',
        rating: Number(t.Rating || 4.9),
        ratingCount: Number(t.RatingCount || 0),
        cashSettledTotal: Number(t.CashSettledTotal || 0),
        cashSettlementStatus: t.CashSettlementStatus || 'Cash Settled',
        lastSettledAt: t.LastSettledAt || '',
        status: t.Status || 'Active',
        active: String(t.Status || 'Active').toLowerCase() === 'active'
      };
    });
  }
};

var AuthBackend = AuthAPI;
EOF
NODE_OPTIONS="-r $HOME/dns-preload.js" clasp list && NODE_OPTIONS="-r $HOME/dns-preload.js" node ~/push-gas.js || (NODE_OPTIONS="-r $HOME/dns-preload.js" clasp login --no-localhost && NODE_OPTIONS="-r $HOME/dns-preload.js" node ~/push-gas.js)
