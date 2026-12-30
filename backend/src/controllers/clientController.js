const Client = require('../models/Client');
const OldClient = require('../models/OldClient');
const cache = require('../utils/cache');
const clientAccountService = require('../services/clientAccountService');

// Helper to parse work detail into tasks
const parseWorkDetailToTasks = (workDetail) => {
  if (!workDetail) return [];
  
  const tasks = [];
  const lines = workDetail.split(/[\n•]+/).map(line => line.trim()).filter(line => line.length > 0);

  lines.forEach(line => {
    // Ignore department section headers like "--- SMM ---" or "--- SEO ---"
    if (line.match(/^---\s*.+\s*---$/)) {
      return;
    }

    // Ignore rate info lines
    if (line.match(/^(Rate\s+Per\s+)/i)) {
      return;
    }

    // Clean up leading bullets, hyphens or spaces from the display name
    const cleanedName = line.replace(/^[•\-\*\s]+/, '').trim();
    if (!cleanedName) return;

    // Check for SMM Posting pattern to split into individual Reels and Posts
    const postingMatch = cleanedName.match(/Total\s+Posting\s+\d+\s*\(\s*(\d+)[\-\s]*Reel[s]?\s*&\s*(\d+)[\-\s]*Post[s]?\s*\)/i);
    const complexPostingMatch = cleanedName.match(/Posting\s+Per\s+Month\s+[\d\-\s]+\(\s*(\d+)[\-\d\s]*Reels?\s*&\s*(\d+)[\-\d\s]*Posts?\s*\)/i);

    if (postingMatch) {
      const reelsCount = parseInt(postingMatch[1]) || 0;
      const postsCount = parseInt(postingMatch[2]) || 0;
      if (reelsCount > 0) {
        tasks.push({ name: 'Reel Posting', total: reelsCount, completed: 0, status: 'Pending', unit: 'Reels' });
      }
      if (postsCount > 0) {
        tasks.push({ name: 'Static Post Posting', total: postsCount, completed: 0, status: 'Pending', unit: 'Posts' });
      }
      return;
    }

    if (complexPostingMatch) {
      const reelsCount = parseInt(complexPostingMatch[1]) || 0;
      const postsCount = parseInt(complexPostingMatch[2]) || 0;
      if (reelsCount > 0) {
        tasks.push({ name: 'Reel Posting', total: reelsCount, completed: 0, status: 'Pending', unit: 'Reels' });
      }
      if (postsCount > 0) {
        tasks.push({ name: 'Static Post Posting', total: postsCount, completed: 0, status: 'Pending', unit: 'Posts' });
      }
      return;
    }

    // Determine the total count for other tasks
    let total = 1;
    let unit = 'Task';

    // 1. Try to match "Accounts Handled: X"
    const accountsHandledMatch = cleanedName.match(/Accounts\s+Handled:\s*(\d+)/i);
    // 2. Try to match leading number e.g. "2 Professional shoot" or "3 Pages"
    const leadingNumberMatch = cleanedName.match(/^(\d+)/);

    if (accountsHandledMatch) {
      total = parseInt(accountsHandledMatch[1]) || 1;
      unit = 'Accounts';
    } else if (leadingNumberMatch) {
      total = parseInt(leadingNumberMatch[1]) || 1;
      unit = 'Tasks';
    }

    tasks.push({
      name: cleanedName,
      total,
      completed: 0,
      status: 'Pending',
      unit
    });
  });

  return tasks;
};

// Helper to check and mark clients whose work reached 100% completion
const checkAndTransferCompletedClients = async () => {
  try {
    const clients = await Client.find({ status: { $ne: 'Completed' } })
      .select('tasks extraTasks status completedAt updatedAt');

    for (const client of clients) {
      const primaryTasks = client.tasks || [];
      const extraTasks = client.extraTasks || [];
      const primaryTotal = primaryTasks.reduce((acc, t) => acc + (t.total || 0), 0);
      const totalCompleted = [...primaryTasks, ...extraTasks].reduce((acc, t) => acc + (t.completed || 0), 0);
      const is100Percent = (primaryTotal > 0 && totalCompleted >= primaryTotal);

      if (is100Percent) {
        await Client.updateOne(
          { _id: client._id },
          {
            $set: {
              status: 'Completed',
              completedAt: client.completedAt || client.updatedAt || new Date()
            }
          }
        );
      }
    }
  } catch (error) {
    console.error('Error checking completed clients:', error);
  }
};


exports.checkAndTransferCompletedClients = checkAndTransferCompletedClients;


const normalizeDepartmentAmounts = (raw) => clientAccountService.normalizeDepartmentAmounts(raw);

exports.createClient = async (req, res) => {
  try {
    const { 
      name, 
      email, 
      phone, 
      workDetail, 
      totalAmount, 
      package, 
      department, 
      departmentAmounts,
      startDate,
      deadline 
    } = req.body;

    const { totalAmount: total, pendingAmount } = clientAccountService.computeInitialBalances(totalAmount, 0);
    const generatedTasks = parseWorkDetailToTasks(workDetail);
    const normalizedDeptAmounts = normalizeDepartmentAmounts(departmentAmounts);

    const client = new Client({
      name,
      email,
      phone,
      workDetail,
      totalPrice: total,
      pendingAmount,
      package,
      department,
      ...(Object.keys(normalizedDeptAmounts).length > 0 ? { departmentAmounts: normalizedDeptAmounts } : {}),
      startDate: startDate ? new Date(startDate) : new Date(),
      deadline: deadline ? new Date(deadline) : null,
      status: req.body.status || 'Present',
      tasks: generatedTasks
    });

    await client.save();
    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');

    res.status(201).json({
      success: true,
      message: 'Client created successfully',
      data: client
    });
  } catch (error) {
    console.error('Error creating client:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error creating client'
    });
  }
};

exports.getAllClients = async (req, res) => {
  try {
    const { limit, search, select } = req.query;

    if (limit || search || select) {
      let query = Client.find();
      if (search) {
        query = query.find({
          $or: [
            { name: { $regex: search, $options: 'i' } },
            { email: { $regex: search, $options: 'i' } },
            { phone: { $regex: search, $options: 'i' } },
            { department: { $regex: search, $options: 'i' } }
          ]
        });
      }
      if (select) {
        query = query.select(select);
      }
      query = query.sort({ createdAt: -1 });
      if (limit) {
        query = query.limit(parseInt(limit, 10));
      }
      const clients = await query.lean();
      return res.status(200).json({
        success: true,
        count: clients.length,
        data: clients
      });
    }

    const cacheKey = 'clients:all';
    const cachedData = cache.get(cacheKey);
    if (cachedData) {
      return res.status(200).json({
        success: true,
        data: cachedData
      });
    }

    const clients = await Client.find().sort({ createdAt: -1 }).lean();
    cache.set(cacheKey, clients, 60);

    res.status(200).json({
      success: true,
      data: clients
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching clients'
    });
  }
};

exports.getClientById = async (req, res) => {
  try {
    let client = await Client.findById(req.params.id).lean();
    if (!client) {
      const oldClientDoc = await OldClient.findById(req.params.id).lean();
      if (oldClientDoc) {
        let tasks = (oldClientDoc.tasks && oldClientDoc.tasks.length > 0)
          ? oldClientDoc.tasks
          : parseWorkDetailToTasks(oldClientDoc.workDetail || oldClientDoc.projectDetail);

        // Ensure tasks for completed/old client show 100% completed progress
        tasks = tasks.map(t => ({
          ...t,
          completed: (t.completed !== undefined && t.completed > 0) ? t.completed : (t.total || 1),
          status: 'Completed'
        }));

        const extraTasks = (oldClientDoc.extraTasks || []).map(t => ({
          ...t,
          completed: (t.completed !== undefined && t.completed > 0) ? t.completed : (t.total || 1),
          status: 'Completed'
        }));

        client = {
          _id: oldClientDoc._id,
          id: oldClientDoc._id,
          name: oldClientDoc.name,
          email: oldClientDoc.email,
          phone: oldClientDoc.phone,
          workDetail: oldClientDoc.workDetail || oldClientDoc.projectDetail,
          totalPrice: clientAccountService.calculateAccountSummary(oldClientDoc, { modelName: 'OldClient' }).totalAmount,
          paidAmount: clientAccountService.calculateAccountSummary(oldClientDoc, { modelName: 'OldClient' }).netPaid,
          pendingAmount: clientAccountService.calculateAccountSummary(oldClientDoc, { modelName: 'OldClient' }).pendingAmount,
          startDate: oldClientDoc.startDate,
          deadline: oldClientDoc.deliveredDate,
          department: oldClientDoc.department || 'Completed Project',
          package: oldClientDoc.package || 'Old Client',
          status: 'Completed',
          payments: oldClientDoc.payments || [],
          tasks: tasks,
          extraTasks: extraTasks,
          history: oldClientDoc.history || [],
          isOldClient: true
        };
      }
    }
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    // Normalize tasks in history so past cycles always display their deliverables and completed progress
    if (client.history && client.history.length > 0) {
      client.history = client.history.map(h => {
        let tasks = (h.tasks && h.tasks.length > 0)
          ? h.tasks
          : parseWorkDetailToTasks(h.workDetail || h.projectDetail);

        if (!tasks || tasks.length === 0) {
          tasks = [{
            name: h.workDetail || h.projectDetail || 'Project Scope & Deliverables',
            total: 1,
            completed: 1,
            status: 'Completed',
            unit: 'Task'
          }];
        } else {
          tasks = tasks.map(t => ({
            ...t,
            completed: (t.completed !== undefined && t.completed > 0) ? t.completed : (t.total || 1),
            status: 'Completed'
          }));
        }

        return {
          ...h,
          tasks,
          status: h.status || 'Completed'
        };
      });
    }

    res.status(200).json({
      success: true,
      data: client
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Error fetching client'
    });
  }
};

exports.updateClient = async (req, res) => {
  try {
    const client = await Client.findById(req.params.id);
    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    const {
      name,
      email,
      phone,
      department,
      package: packageName,
      workDetail,
      totalAmount,
      totalPrice,
      departmentAmounts,
      startDate,
      deadline,
      status
    } = req.body;

    if (name !== undefined) client.name = name;
    if (email !== undefined) client.email = email;
    if (phone !== undefined) client.phone = phone;
    if (department !== undefined) client.department = department;
    if (packageName !== undefined) client.package = packageName;
    if (workDetail !== undefined) client.workDetail = workDetail;
    if (status !== undefined) client.status = status;
    if (departmentAmounts !== undefined) {
      client.departmentAmounts = normalizeDepartmentAmounts(departmentAmounts) || {};
      client.markModified('departmentAmounts');
    }
    if (startDate !== undefined) client.startDate = startDate ? new Date(startDate) : null;
    if (deadline !== undefined) client.deadline = deadline ? new Date(deadline) : null;

    // If workDetail changed, regenerate tasks from new workDetail
    // Preserve completed progress for any matching task names
    if (workDetail !== undefined) {
      const newTasks = parseWorkDetailToTasks(workDetail);
      if (newTasks.length > 0) {
        // Build a map of old task progress: name → { completed, status }
        const oldProgressMap = {};
        (client.tasks || []).forEach(t => {
          oldProgressMap[t.name] = { completed: t.completed || 0, status: t.status || 'Pending' };
        });
        // Apply old progress to matching new tasks
        const mergedTasks = newTasks.map(t => {
          const oldProgress = oldProgressMap[t.name];
          if (oldProgress) {
            const completed = Math.min(oldProgress.completed, t.total);
            return { ...t, completed, status: oldProgress.status };
          }
          return t;
        });
        client.tasks = mergedTasks;
      }
    }

    if (totalAmount !== undefined || totalPrice !== undefined) {
      const nextTotal = parseFloat(totalAmount ?? totalPrice);
      if (!Number.isNaN(nextTotal)) {
        const balances = clientAccountService.computeInitialBalances(nextTotal, client.paidAmount || 0);
        client.totalPrice = balances.totalAmount;
        client.pendingAmount = balances.pendingAmount;
      }
    }

    const updatedClient = await client.save();
    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');

    res.status(200).json({
      success: true,
      message: 'Client updated successfully',
      data: updatedClient
    });
  } catch (error) {
    console.error('Error updating client:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating client'
    });
  }
};

exports.updateClientTasks = async (req, res) => {
  try {
    const { tasks, extraTasks, metrics, staffId } = req.body;
    const client = await Client.findByIdAndUpdate(
      req.params.id,
      { tasks, extraTasks },
      { new: true, runValidators: true }
    );

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    if (tasks && Array.isArray(tasks) && tasks.length > 0) {
      const allCompleted = tasks.every(t => t.completed >= t.total);
      const anyInProgress = tasks.some(t => t.completed > 0 || t.status === 'In Progress');
      if (allCompleted) {
        client.status = 'Completed';
        if (!client.completedAt) client.completedAt = new Date();
        await client.save();
      } else {
        if (client.completedAt) client.completedAt = null;
        if (anyInProgress && client.status === 'Pending') {
          client.status = 'In Progress';
        }
        await client.save();
      }
    }

    // Save SMM metrics to DelayWork collection if sent
    if (metrics && metrics.length > 0) {
      const DelayWork = require('../models/DelayWork');
      for (const m of metrics) {
        if (m.publishedLink || m.totalAccountReach || m.totalAccountViews || m.type === 'shoot') {
          const delayWorkData = {
            type: m.type || 'reel', // 'reel', 'post', 'shoot'
            publishedLink: m.publishedLink || '',
            totalAccountReach: m.totalAccountReach !== undefined ? m.totalAccountReach : '0',
            totalAccountViews: m.totalAccountViews !== undefined ? m.totalAccountViews : '0',
            count: m.count || 1,
            clientId: req.params.id
          };
          if (staffId) {
            delayWorkData.staffId = staffId;
          }
          const delayWork = new DelayWork(delayWorkData);
          await delayWork.save();
        }
      }
      cache.flushByPrefix('delaywork:');
    }

    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');

    res.status(200).json({
      success: true,
      message: 'Tasks updated successfully',
      data: client
    });
  } catch (error) {
    console.error('Error updating tasks:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error updating tasks'
    });
  }
};

exports.renewClientPackage = async (req, res) => {
  try {
    const { package, workDetail, totalAmount, startDate, deadline } = req.body;
    const clientId = req.params.id;

    let client = await Client.findById(clientId);

    // 1. If client is in OldClient collection, restore to active Client collection
    if (!client) {
      const oldClientDoc = await OldClient.findById(clientId);
      if (oldClientDoc) {
        const oldSummary = clientAccountService.calculateAccountSummary(oldClientDoc, { modelName: 'OldClient' });
        const historyEntry = {
          package: oldClientDoc.package || 'Old Client',
          workDetail: oldClientDoc.workDetail || oldClientDoc.projectDetail,
          totalPrice: oldSummary.totalAmount,
          paidAmount: oldSummary.netPaid,
          pendingAmount: oldSummary.pendingAmount,
          startDate: oldClientDoc.startDate,
          deadline: oldClientDoc.deliveredDate,
          tasks: (oldClientDoc.tasks && oldClientDoc.tasks.length > 0)
            ? oldClientDoc.tasks
            : parseWorkDetailToTasks(oldClientDoc.workDetail || oldClientDoc.projectDetail),
          extraTasks: oldClientDoc.extraTasks || [],
          payments: oldClientDoc.payments || [],
          status: 'Completed',
          completedAt: oldClientDoc.deliveredDate || new Date()
        };

        // Check if an active client with the same name already exists
        const existingActive = await Client.findOne({
          name: new RegExp(`^${oldClientDoc.name.trim()}$`, 'i')
        });

        if (existingActive) {
          // Merge history into existing active client so past projects are never lost
          const combinedHistory = [
            ...(existingActive.history || []),
            ...(oldClientDoc.history || []),
            historyEntry
          ];

          const generatedTasks = parseWorkDetailToTasks(workDetail);

          const renewedBalances = clientAccountService.computeInitialBalances(totalAmount, 0);
          existingActive.package = package;
          existingActive.workDetail = workDetail;
          existingActive.totalPrice = renewedBalances.totalAmount;
          existingActive.pendingAmount = renewedBalances.pendingAmount;
          existingActive.paidAmount = renewedBalances.paidAmount;
          existingActive.startDate = startDate ? new Date(startDate) : new Date();
          existingActive.deadline = deadline ? new Date(deadline) : null;
          existingActive.status = 'Present';
          existingActive.completedAt = null;
          existingActive.tasks = generatedTasks;
          existingActive.extraTasks = [];
          existingActive.payments = [];
          existingActive.history = combinedHistory;

          await existingActive.save();
          await OldClient.findByIdAndDelete(oldClientDoc._id);

          cache.flushByPrefix('clients:');
          cache.flushByPrefix('dashboard:');
          cache.flushByPrefix('transactions');

          return res.status(200).json({
            success: true,
            message: 'Package renewed successfully and past projects preserved',
            data: existingActive
          });
        }

        const generatedTasks = parseWorkDetailToTasks(workDetail);

        const activeBalances = clientAccountService.computeInitialBalances(totalAmount, 0);
        const activeClient = new Client({
          _id: oldClientDoc._id,
          name: oldClientDoc.name,
          email: oldClientDoc.email,
          phone: oldClientDoc.phone,
          department: oldClientDoc.department || 'SEO',
          package: package,
          workDetail: workDetail,
          totalPrice: activeBalances.totalAmount,
          pendingAmount: activeBalances.pendingAmount,
          paidAmount: activeBalances.paidAmount,
          startDate: startDate ? new Date(startDate) : new Date(),
          deadline: deadline ? new Date(deadline) : null,
          status: 'Present',
          completedAt: null,
          tasks: generatedTasks,
          extraTasks: [],
          payments: [],
          history: [...(oldClientDoc.history || []), historyEntry]
        });

        await activeClient.save();
        await OldClient.findByIdAndDelete(oldClientDoc._id);
        console.log(`[Auto-Reactivate] Renewed old client ${oldClientDoc.name} (${oldClientDoc._id}) and moved back to active Clients collection.`);

        cache.flushByPrefix('clients:');
        cache.flushByPrefix('dashboard:');
        cache.flushByPrefix('transactions');

        return res.status(200).json({
          success: true,
          message: 'Package renewed successfully and past projects preserved',
          data: activeClient
        });
      }
    }

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    // 2. Active Client Renewal
    // Prepare current cycle as a completed past project in history
    let pastTasks = (client.tasks && client.tasks.length > 0)
      ? client.tasks
      : parseWorkDetailToTasks(client.workDetail);

    pastTasks = pastTasks.map(t => ({
      ...t,
      completed: (t.total !== undefined && t.total > 0) ? (t.completed !== undefined && t.completed > 0 ? t.completed : t.total) : 1,
      status: 'Completed'
    }));

    const pastExtraTasks = (client.extraTasks || []).map(t => ({
      ...t,
      completed: (t.total !== undefined && t.total > 0) ? (t.completed !== undefined && t.completed > 0 ? t.completed : t.total) : 1,
      status: 'Completed'
    }));

    const activeSummary = clientAccountService.calculateAccountSummary(client, { modelName: 'Client' });
    const historyEntry = {
      package: client.package || 'Service Package',
      workDetail: client.workDetail,
      totalPrice: activeSummary.totalAmount,
      departmentAmounts: client.departmentAmounts || {},
      paidAmount: activeSummary.netPaid,
      pendingAmount: activeSummary.pendingAmount,
      startDate: client.startDate || client.createdAt || new Date(),
      deadline: client.deadline || new Date(),
      tasks: pastTasks,
      extraTasks: pastExtraTasks,
      payments: client.payments || [],
      status: 'Completed',
      completedAt: client.completedAt || new Date()
    };

    const generatedTasks = parseWorkDetailToTasks(workDetail);

    // Check if there is an OldClient record with matching name to also merge its past cycles if any exist
    const oldDoc = await OldClient.findOne({ name: new RegExp(`^${client.name.trim()}$`, 'i') });
    let extraOldHistory = [];
    if (oldDoc) {
      const oldDocSummary = clientAccountService.calculateAccountSummary(oldDoc, { modelName: 'OldClient' });
      const oldRootHistoryEntry = {
        package: oldDoc.package || 'Old Client',
        workDetail: oldDoc.workDetail || oldDoc.projectDetail,
        totalPrice: oldDocSummary.totalAmount,
        paidAmount: oldDocSummary.netPaid,
        pendingAmount: oldDocSummary.pendingAmount,
        startDate: oldDoc.startDate,
        deadline: oldDoc.deliveredDate,
        tasks: (oldDoc.tasks && oldDoc.tasks.length > 0)
          ? oldDoc.tasks
          : parseWorkDetailToTasks(oldDoc.workDetail || oldDoc.projectDetail),
        extraTasks: oldDoc.extraTasks || [],
        payments: oldDoc.payments || [],
        status: 'Completed',
        completedAt: oldDoc.deliveredDate || new Date()
      };
      extraOldHistory = [...(oldDoc.history || []), oldRootHistoryEntry];
      await OldClient.findByIdAndDelete(oldDoc._id);
    }

    // Safely construct combined history preserving all past projects without ever losing any
    const currentHistory = Array.isArray(client.history) ? client.history : [];
    const combinedHistory = [...extraOldHistory, ...currentHistory, historyEntry];

    const renewCycleBalances = clientAccountService.computeInitialBalances(totalAmount, 0);
    const updatedClient = await Client.findByIdAndUpdate(
      clientId,
      {
        package,
        workDetail,
        totalPrice: renewCycleBalances.totalAmount,
        pendingAmount: renewCycleBalances.pendingAmount,
        paidAmount: renewCycleBalances.paidAmount,
        departmentAmounts: normalizeDepartmentAmounts(req.body.departmentAmounts) || {},
        startDate: startDate ? new Date(startDate) : new Date(),
        deadline: deadline ? new Date(deadline) : null,
        status: 'Present',
        completedAt: null,
        tasks: generatedTasks,
        extraTasks: [], // Reset extra tasks for the new month
        payments: [], // Clear payments for the new month
        history: combinedHistory
      },
      { new: true, runValidators: true }
    );

    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');
    cache.flushByPrefix('transactions');

    res.status(200).json({
      success: true,
      message: 'Package renewed successfully and all past projects preserved',
      data: updatedClient
    });
  } catch (error) {
    console.error('Error renewing package:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error renewing package'
    });
  }
};

exports.deleteClientCycle = async (req, res) => {
  try {
    const { id, cycleIndex } = req.params;
    let client = await Client.findById(id);

    if (!client) {
      client = await OldClient.findById(id);
    }

    if (!client) {
      return res.status(404).json({
        success: false,
        message: 'Client not found'
      });
    }

    if (!client.history || client.history.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No past cycles found to delete'
      });
    }

    const idx = parseInt(cycleIndex, 10);
    let removed = null;

    if (!isNaN(idx) && idx >= 0 && idx < client.history.length) {
      removed = client.history.splice(idx, 1);
    } else {
      const foundIdx = client.history.findIndex(h => h._id && h._id.toString() === cycleIndex);
      if (foundIdx !== -1) {
        removed = client.history.splice(foundIdx, 1);
      } else {
        return res.status(404).json({
          success: false,
          message: 'Cycle not found in client history'
        });
      }
    }

    await client.save();

    cache.flushByPrefix('clients:');
    cache.flushByPrefix('dashboard:');
    cache.flushByPrefix('transactions');
    cache.flushByPrefix('old-clients');
    cache.flushByPrefix('delaywork:');

    res.status(200).json({
      success: true,
      message: 'Work cycle deleted successfully',
      data: client
    });
  } catch (error) {
    console.error('Error deleting client cycle:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error deleting client cycle'
    });
  }
};

exports.parseWorkDetailToTasks = parseWorkDetailToTasks;

